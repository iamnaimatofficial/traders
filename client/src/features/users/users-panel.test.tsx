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
  phone: '03001110000',
  secondaryPhone: null,
  address: null,
  cnic: null,
  joiningDate: '2024-03-15',
  salaryType: 'FIXED' as const,
  salary: '50000',
  commissionRate: '0',
  recoveryRate: '0',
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
  phone: '03002220000',
  secondaryPhone: null,
  address: null,
  cnic: null,
  joiningDate: '2024-03-15',
  salaryType: 'FIXED' as const,
  salary: '50000',
  commissionRate: '0',
  recoveryRate: '0',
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
  phone: '03003330000',
  secondaryPhone: null,
  address: null,
  cnic: null,
  joiningDate: '2024-03-15',
  salaryType: 'COMMISSION' as const,
  salary: '0',
  commissionRate: '2.5',
  recoveryRate: '0',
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

const SESSION = {
  'GET /api/auth/me': dataResponse(currentUser),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
  ...ROLES,
  ...AREAS,
};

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
    await userEvent.type(screen.getByLabelText(/^phone number$/i), '0300 1234567');
    await userEvent.type(screen.getByLabelText(/email address/i), 'new@naimat.test');
    await userEvent.type(screen.getByLabelText(/^salary$/i), '45000');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.selectOptions(await screen.findByLabelText(/^role$/i), STAFF_ROLE.id);
    await userEvent.click(screen.getByRole('button', { name: /create user/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/users');
      expect(post?.body).toMatchObject({
        name: 'New Person',
        phone: '0300 1234567',
        email: 'new@naimat.test',
        // The blank optional fields travel as null, which the server reads as
        // "not given" — distinct from a missing key, which means "leave alone".
        secondaryPhone: null,
        address: null,
        cnic: null,
        salaryType: 'FIXED',
        salary: '45000',
        commissionRate: '0',
        recoveryRate: '0',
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

  describe('the staff record', () => {
    const openAdd = async () => {
      stub = stubFetch({
        ...SESSION,
        'GET /api/users': usersPage([owner]),
        'POST /api/users': dataResponse({ ...sara, id: 'u9' }),
      });
      renderWithProviders(<UsersPanel />, { user: currentUser });
      await userEvent.click(await screen.findByRole('button', { name: /add user/i }));
      await userEvent.type(screen.getByLabelText(/full name/i), 'New Person');
      await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
      await userEvent.selectOptions(await screen.findByLabelText(/^role$/i), STAFF_ROLE.id);
    };
    const posted = () => stub?.calls.find((call) => call.key === 'POST /api/users')?.body as Record<string, unknown>;

    it('asks for a joining date when the box is emptied, instead of sending it blank', async () => {
      // The server cannot read an empty date, so it would answer with a field error
      // after the round trip; the form says so first, in the person's words.
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.type(screen.getByLabelText(/^salary$/i), '45000');
      const joined = screen.getByLabelText(/joining date/i, { selector: 'input' });
      await userEvent.clear(joined);
      await userEvent.tab();
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));

      expect(await screen.findByText('Choose the joining date.')).toBeInTheDocument();
      expect(stub?.calls.some((call) => call.key === 'POST /api/users')).toBe(false);
      // A date that is left blank has no business being cleared with a button either.
      await userEvent.click(screen.getByRole('button', { name: /open calendar/i }));
      expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    });

    it('requires a phone number but not an email', async () => {
      // Between the two identifiers one has to be guaranteed, or the person
      // created here would have no way to sign in.
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^salary$/i), '45000');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));

      expect(await screen.findByText('Phone number is required.')).toBeInTheDocument();
      expect(stub?.calls.some((call) => call.key === 'POST /api/users')).toBe(false);

      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));
      await waitFor(() => expect(posted()).toMatchObject({ phone: '03001234567', email: null }));
    });

    it('shows only the fields the pay type uses', async () => {
      // A greyed-out salary beside a live percentage only invites somebody to
      // fill in the wrong one.
      await openAdd();
      const shown = () => ({
        salary: screen.queryByLabelText(/^salary$/i) !== null,
        sales: screen.queryByLabelText('% on sales') !== null,
        recovery: screen.queryByLabelText('% on recovery') !== null,
      });
      expect(shown()).toEqual({ salary: true, sales: false, recovery: false });

      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Commission only');
      expect(shown()).toEqual({ salary: false, sales: true, recovery: true });

      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary + incentive');
      expect(shown()).toEqual({ salary: true, sales: true, recovery: true });
    });

    it('refuses a pay type with no figure behind it', async () => {
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));
      expect(await screen.findByText('Enter the salary.')).toBeInTheDocument();

      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary + incentive');
      await userEvent.type(screen.getByLabelText(/^salary$/i), '30000');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));
      expect(await screen.findByText('Enter a percentage on sales, on recovery, or both.')).toBeInTheDocument();
      expect(stub?.calls.some((call) => call.key === 'POST /api/users')).toBe(false);
    });

    it('sends a salary and both percentages for a salary with an incentive', async () => {
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary + incentive');
      await userEvent.type(screen.getByLabelText(/^salary$/i), '30000');
      await userEvent.type(screen.getByLabelText('% on sales'), '2');
      await userEvent.type(screen.getByLabelText('% on recovery'), '4');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));

      await waitFor(() =>
        expect(posted()).toMatchObject({ salaryType: 'SALARY_COMMISSION', salary: '30000', commissionRate: '2', recoveryRate: '4' }),
      );
    });

    it('sends only the pay figures the chosen type uses, and recovery alone is enough', async () => {
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.type(screen.getByLabelText(/^salary$/i), '30000');
      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Commission only');
      await userEvent.type(screen.getByLabelText('% on recovery'), '4');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));

      await waitFor(() =>
        expect(posted()).toMatchObject({ salaryType: 'COMMISSION', salary: '0', commissionRate: '0', recoveryRate: '4' }),
      );
    });

    it('is not held up by a bad figure in a field the type no longer uses', async () => {
      await openAdd();
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '03001234567');
      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary + incentive');
      await userEvent.type(screen.getByLabelText(/^salary$/i), '30000');
      await userEvent.type(screen.getByLabelText('% on recovery'), '4%');
      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary only');
      await userEvent.click(screen.getByRole('button', { name: /create user/i }));

      await waitFor(() => expect(posted()).toMatchObject({ salaryType: 'FIXED', salary: '30000', recoveryRate: '0' }));
    });

    it('says when the role can never earn the percentage', async () => {
      await openAdd();
      const warning = /this role cannot book orders, so these percentages will earn nothing/i;
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Salary + incentive');
      expect(screen.getByText(warning)).toBeInTheDocument();

      await userEvent.selectOptions(screen.getByLabelText(/^role$/i), BOOKER_ROLE.id);
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    });

    it('opens with the pay already stored, and sends all of it when one figure changes', async () => {
      const bilal = { ...imran, salaryType: 'SALARY_COMMISSION', salary: '30000', commissionRate: '2', recoveryRate: '4' };
      stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, bilal]), 'PATCH /api/users/u3': dataResponse(bilal) });
      renderWithProviders(<UsersPanel />, { user: currentUser });

      const row = (await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement;
      expect(row).toHaveTextContent(/Rs 30,000.00 \+ 2% sales, 4% recovery/);
      await userEvent.click(within(row).getByRole('button', { name: /edit/i }));
      expect(await screen.findByLabelText(/^salary$/i)).toHaveValue('30000');
      expect(screen.getByLabelText('% on sales')).toHaveValue('2');
      const recovery = screen.getByLabelText('% on recovery');
      expect(recovery).toHaveValue('4');
      await userEvent.clear(recovery);
      await userEvent.type(recovery, '5');
      await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() =>
        expect(stub?.calls.find((call) => call.key === 'PATCH /api/users/u3')?.body).toEqual({
          salaryType: 'SALARY_COMMISSION',
          salary: '30000',
          commissionRate: '2',
          recoveryRate: '5',
        }),
      );
    });

    it('shows the phone on the row, and the pay a booker is on', async () => {
      stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, imran]) });
      renderWithProviders(<UsersPanel />, { user: currentUser });

      const row = (await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement;
      expect(within(row).getByText(/03003330000/)).toBeInTheDocument();
      expect(within(row).getByText('2.5% sales')).toBeInTheDocument();
    });
  });
});
