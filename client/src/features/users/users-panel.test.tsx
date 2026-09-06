import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { UsersPanel } from './users-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const currentUser = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const usersPage = (rows: unknown[], total = rows.length) => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 10, pageCount: Math.max(1, Math.ceil(total / 10)) } },
});

const ADMIN_ROLE = { id: 'r1', slug: 'administrator', name: 'Administrator', active: true };
const STAFF_ROLE = { id: 'r2', slug: 'staff', name: 'Staff', active: true };
const BOOKER_ROLE = { id: 'r3', slug: 'order-booker', name: 'Order Booker', active: true };

const role = (base: typeof ADMIN_ROLE, permissions: string[], userCount: number, locked = false) => ({
  ...base,
  description: null,
  system: true,
  permissions,
  userCount,
  permissionsLocked: locked,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

/** Roles are rows now, so the picker's options have to be served like any list. */
const ROLES = {
  'GET /api/roles': {
    status: 200,
    body: {
      data: [
        role(ADMIN_ROLE, ['users.manage'], 1, true),
        role(STAFF_ROLE, ['invoices.create'], 1),
        role(BOOKER_ROLE, ['orders.book'], 0),
      ],
      meta: { total: 3, page: 1, pageSize: 100, pageCount: 1 },
    },
  },
};

const AREAS = {
  'GET /api/recovery-areas': {
    status: 200,
    body: {
      data: [
        {
          id: 'a1',
          name: 'Iqbal Town',
          routeDay: 'MONDAY',
          notes: null,
          active: true,
          customerCount: 4,
          createdAt: '2026-08-01T09:00:00.000Z',
          updatedAt: '2026-08-01T09:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, pageSize: 100, pageCount: 1 },
    },
  },
};

const owner = {
  id: 'u1',
  name: 'Owner',
  email: 'owner@naimat.test',
  roleId: ADMIN_ROLE.id,
  role: ADMIN_ROLE,
  canBookOrders: false,
  routes: [],
  active: true,
  lastLoginAt: '2026-09-01T09:00:00.000Z',
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-09-01T09:00:00.000Z',
};

const sara = {
  id: 'u2',
  name: 'Sara Iqbal',
  email: 'sara@naimat.test',
  roleId: STAFF_ROLE.id,
  role: STAFF_ROLE,
  canBookOrders: false,
  routes: [],
  active: false,
  lastLoginAt: null,
  createdAt: '2026-08-10T09:00:00.000Z',
  updatedAt: '2026-08-10T09:00:00.000Z',
};

/** An order booker, with the round they walk. */
const imran = {
  id: 'u3',
  name: 'Imran Yousaf',
  email: 'imran@naimat.test',
  roleId: BOOKER_ROLE.id,
  role: BOOKER_ROLE,
  canBookOrders: true,
  routes: [{ id: 'a1', name: 'Iqbal Town', routeDay: 'MONDAY', active: true }],
  active: true,
  lastLoginAt: null,
  createdAt: '2026-08-10T09:00:00.000Z',
  updatedAt: '2026-08-10T09:00:00.000Z',
};

const SESSION = { 'GET /api/auth/me': dataResponse(currentUser), ...ROLES, ...AREAS };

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
    await userEvent.selectOptions(await screen.findByLabelText(/^role$/i), STAFF_ROLE.id);
    await userEvent.click(screen.getByRole('button', { name: /create user/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/users');
      expect(post?.body).toEqual({
        name: 'New Person',
        email: 'new@naimat.test',
        password: 'CorrectHorse1!',
        roleId: STAFF_ROLE.id,
        routeIds: [],
        active: true,
      });
    });
  });

  it('refuses to create a user with no role, rather than picking one for them', async () => {
    // A role is what decides access, so guessing at it would be guessing at
    // what a new person is allowed to do.
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add user/i }));
    await userEvent.type(screen.getByLabelText(/full name/i), 'New Person');
    await userEvent.type(screen.getByLabelText(/email address/i), 'new@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /create user/i }));

    expect(await screen.findByText('Choose a role.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/users')).toBe(false);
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
      // No password, role or routes: an untouched field must not be rewritten.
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

describe('changing your own sign-in details', () => {
  it('tells the user to sign in again instead of leaving them on a dead session', async () => {
    // The server ends every session for this account when the email changes, and
    // issues no replacement cookie. Before this, the dialog closed on success and
    // the next refetch answered 401, so the user was bounced to the sign-in
    // screen with no idea why.
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, sara]),
      'PATCH /api/users/u1': dataResponse({ ...owner, email: 'newowner@naimat.test' }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const ownerRow = (await screen.findByText('(you)')).closest('tr') as HTMLElement;
    await userEvent.click(within(ownerRow).getByRole('button', { name: /edit/i }));

    const email = await screen.findByLabelText(/email address/i);
    await userEvent.clear(email);
    await userEvent.type(email, 'newowner@naimat.test');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByRole('heading', { name: /sign in again/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in again/i })).toBeInTheDocument();
  });

  it('leaves the dialog alone when the edit cannot end the session', async () => {
    // Renaming somebody — including yourself — is a label change, not a
    // credential change, so it must not interrupt the work in progress.
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, sara]),
      'PATCH /api/users/u1': dataResponse({ ...owner, name: 'Owner Renamed' }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const ownerRow = (await screen.findByText('(you)')).closest('tr') as HTMLElement;
    await userEvent.click(within(ownerRow).getByRole('button', { name: /edit/i }));

    const name = await screen.findByLabelText(/full name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Owner Renamed');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patched = stub?.calls.find((call) => call.key === 'PATCH /api/users/u1');
      expect(patched).toBeDefined();
    });
    expect(screen.queryByRole('heading', { name: /sign in again/i })).not.toBeInTheDocument();
  });

  it('does not interrupt an administrator editing somebody else', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, sara]),
      'PATCH /api/users/u2': dataResponse({ ...sara, email: 'sara.new@naimat.test' }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const saraRow = (await screen.findByText('Sara Iqbal')).closest('tr') as HTMLElement;
    await userEvent.click(within(saraRow).getByRole('button', { name: /edit/i }));

    const email = await screen.findByLabelText(/email address/i);
    await userEvent.clear(email);
    await userEvent.type(email, 'sara.new@naimat.test');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patched = stub?.calls.find((call) => call.key === 'PATCH /api/users/u2');
      expect(patched).toBeDefined();
    });
    // Their session ends, not the administrator's.
    expect(screen.queryByRole('heading', { name: /sign in again/i })).not.toBeInTheDocument();
  });
});

describe('order booker route assignment', () => {
  it('shows the rounds a booker works on their row, without opening the editor', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, imran]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const row = (await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Order Booker')).toBeInTheDocument();
    expect(within(row).getByText('Iqbal Town')).toBeInTheDocument();
  });

  it('offers the area routes section only to a role that can book orders', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, sara, imran]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    // Staff: no rounds, so no section.
    const saraRow = (await screen.findByText('Sara Iqbal')).closest('tr') as HTMLElement;
    await userEvent.click(within(saraRow).getByRole('button', { name: /edit/i }));
    await screen.findByLabelText(/full name/i);
    expect(screen.queryByRole('group', { name: /area routes/i })).not.toBeInTheDocument();

    // Moving them to a booking role reveals it, without saving anything first.
    await userEvent.selectOptions(screen.getByLabelText(/^role$/i), BOOKER_ROLE.id);
    expect(await screen.findByRole('group', { name: /area routes/i })).toBeInTheDocument();
    expect(await screen.findByRole('checkbox', { name: /iqbal town/i })).not.toBeChecked();
  });

  it('sends the routes an administrator ticked', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, imran]),
      'PATCH /api/users/u3': dataResponse({ ...imran, routes: [] }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const row = (await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    const iqbal = await screen.findByRole('checkbox', { name: /iqbal town/i });
    expect(iqbal).toBeChecked();
    await userEvent.click(iqbal);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/users/u3');
      // Only the routes: unticking a round is not a reason to rewrite anything else.
      expect(patch?.body).toEqual({ routeIds: [] });
    });
  });

  it('releases a booker’s rounds when they are moved to a role that cannot book', async () => {
    // Otherwise the round would stay held by somebody who can no longer walk it,
    // and nobody else could be given it.
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, imran]),
      'PATCH /api/users/u3': dataResponse({ ...imran, role: STAFF_ROLE, roleId: STAFF_ROLE.id, routes: [] }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const row = (await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    await userEvent.selectOptions(await screen.findByLabelText(/^role$/i), STAFF_ROLE.id);
    expect(screen.queryByRole('group', { name: /area routes/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/users/u3');
      expect(patch?.body).toEqual({ roleId: STAFF_ROLE.id, routeIds: [] });
    });
  });
});
