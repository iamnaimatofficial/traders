import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { RolesPanel } from './roles-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const currentUser = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const role = (over: Partial<Record<string, unknown>> & { id: string; name: string }) => ({
  slug: over.name.toString().toLowerCase().replace(/\W+/g, '-'),
  description: null,
  system: false,
  active: true,
  permissions: ['stock.view'],
  userCount: 0,
  permissionsLocked: false,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
  ...over,
});

const ADMIN_ROLE = role({
  id: 'r1',
  name: 'Administrator',
  system: true,
  permissions: ['users.manage', 'roles.manage', 'stock.view'],
  userCount: 1,
  permissionsLocked: true,
});
const STOREKEEPER = role({ id: 'r2', name: 'Storekeeper', permissions: ['stock.view', 'stock.record'], userCount: 3 });

const rolesPage = (rows: unknown[]) => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 10, pageCount: 1 } },
});

/** The server owns this list; the editor renders whatever it sends. */
const CATALOGUE = dataResponse([
  {
    group: 'Records',
    permissions: [
      { key: 'stock.view', label: 'View stock', description: 'See what is on the shelf.' },
      { key: 'stock.record', label: 'Record stock movements', description: 'Adjust stock by hand.' },
    ],
  },
  {
    group: 'Administration',
    permissions: [
      { key: 'users.manage', label: 'Manage users', description: 'Add people and set what they may do.' },
    ],
  },
]);

const SESSION = {
  'GET /api/auth/me': dataResponse(currentUser),
  'GET /api/roles/permissions': CATALOGUE,
};

describe('RolesPanel', () => {
  it('lists roles with how many hold them', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/roles': rolesPage([ADMIN_ROLE, STOREKEEPER]) });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    const row = (await screen.findByText('Storekeeper')).closest('tr') as HTMLElement;
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(row).getByText('2')).toBeInTheDocument();

    // Administrator holds everything, so a count would be noise.
    const admin = screen.getByText('Administrator').closest('tr') as HTMLElement;
    expect(within(admin).getByText('All')).toBeInTheDocument();
    expect(within(admin).getByText('(built in)')).toBeInTheDocument();
  });

  it('creates a role from the permissions the server offers', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/roles': rolesPage([ADMIN_ROLE]),
      'POST /api/roles': dataResponse(STOREKEEPER),
    });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add role/i }));
    await userEvent.type(await screen.findByLabelText(/^name$/i), 'Storekeeper');
    await userEvent.click(await screen.findByRole('checkbox', { name: /view stock/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /record stock movements/i }));
    await userEvent.click(screen.getByRole('button', { name: /create role/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/roles');
      expect(post?.body).toEqual({
        name: 'Storekeeper',
        description: null,
        permissions: ['stock.view', 'stock.record'],
        active: true,
      });
    });
  });

  it('refuses a role that can do nothing', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/roles': rolesPage([ADMIN_ROLE]) });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add role/i }));
    await userEvent.type(await screen.findByLabelText(/^name$/i), 'Ghost');
    await userEvent.click(screen.getByRole('button', { name: /create role/i }));

    expect(await screen.findByText(/at least one permission/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/roles')).toBe(false);
  });

  it('locks the Administrator role and says why', async () => {
    // The way back in cannot be narrowed, and the reason has to be visible —
    // a disabled checkbox with no explanation is just a broken form.
    stub = stubFetch({ ...SESSION, 'GET /api/roles': rolesPage([ADMIN_ROLE]) });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    const row = (await screen.findByText('Administrator')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByText(/always holds every permission/i)).toBeInTheDocument();
    expect(await screen.findByRole('checkbox', { name: /view stock/i })).toBeDisabled();
    // Every box is shown ticked, because that is the truth about this role.
    expect(screen.getByRole('checkbox', { name: /record stock movements/i })).toBeChecked();
    // A built-in role cannot be retired either.
    expect(screen.getByRole('checkbox', { name: /active/i })).toBeDisabled();
  });

  it('never sends Administrator’s permissions, so the server has nothing to refuse', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/roles': rolesPage([ADMIN_ROLE]),
      'PATCH /api/roles/r1': dataResponse({ ...ADMIN_ROLE, name: 'Owner' }),
    });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    const row = (await screen.findByText('Administrator')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    const name = await screen.findByLabelText(/^name$/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Owner');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/roles/r1');
      expect(patch?.body).toEqual({ name: 'Owner' });
    });
  });

  it('warns how many people a change will sign out', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/roles': rolesPage([ADMIN_ROLE, STOREKEEPER]) });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    const row = (await screen.findByText('Storekeeper')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByText(/3 users hold this role/i)).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/roles': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<RolesPanel />, { user: currentUser });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
