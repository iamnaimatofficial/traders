import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pencil, Plus, UserRound } from 'lucide-react';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';

import { DataTable } from '@/components/ui/data-table';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatDateTime, formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useCurrentUser } from '@/features/auth/session';
import { fetchRoles, rolesQueryKey } from '@/features/roles/roles.api';
import { fetchUsers, usersQueryKey } from './users.api';
import type { ManagedUser, UsersQuery } from './users.api';
import { UserFormDialog } from './user-form-dialog';

const PAGE_SIZE = 10;

export function UsersPanel() {
  const currentUser = useCurrentUser();
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as UsersQuery['status'],
    roleId: 'all' as UsersQuery['roleId'],
  });

  // Roles are data, so the filter's options are fetched rather than listed.
  const rolesQuery = useQuery({
    queryKey: rolesQueryKey({ status: 'all', pageSize: 100 }),
    queryFn: ({ signal }) => fetchRoles({ search: '', status: 'all', page: 1, pageSize: 100 }, signal),
    staleTime: 60_000,
  });

  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: UsersQuery = {
    search: debouncedSearch,
    status: filters.status,
    roleId: filters.roleId,
    page,
    pageSize: PAGE_SIZE,
  };

  const users = useQuery({
    queryKey: usersQueryKey(query),
    queryFn: ({ signal }) => fetchUsers(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<ManagedUser>[] = [
    {
      key: 'name',
      header: 'User',
      render: (row) => (
        <span className="flex items-center gap-3">
          <InitialsAvatar name={row.name} size="sm" />
          <span className="min-w-0">
            <span className="block font-medium">
              {row.name}
              {row.id === currentUser.id && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
            </span>
            {/* The phone leads: it is the identifier everybody has, and the one
                an administrator reads out when somebody cannot sign in. The email
                follows only when there is one. */}
            <span className="block text-xs text-muted-foreground">
              {[row.phone, row.email].filter(Boolean).join(', ') || '—'}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'pay',
      priority: 3,
      header: 'Pay',
      align: 'right',
      className: 'tabular whitespace-nowrap',
      render: (row) =>
        row.salaryType === 'COMMISSION' ? (
          <span>
            {row.commissionRate}% <span className="text-xs text-muted-foreground">commission</span>
          </span>
        ) : (
          <span>{formatMoney(row.salary, currency)}</span>
        ),
    },
    {
      key: 'role',
      priority: 2,
      header: 'Role',
      render: (row) => (
        <>
          <span className="block">{row.role.name}</span>
          {/* Rounds are shown on the row itself: which areas a booker covers is
              the thing an administrator most often opens this screen to check,
              and making them open the editor to find out wastes the trip. */}
          {row.routes.length > 0 && (
            <span className="block text-xs text-muted-foreground">
              {row.routes.map((route) => route.name).join(', ')}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'status', align: 'center',
      header: 'Status',
      render: (row) => <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
    },
    {
      key: 'lastLoginAt',
      priority: 3,
      header: 'Last sign-in',
      className: 'whitespace-nowrap text-muted-foreground',
      render: (row) => formatDateTime(row.lastLoginAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          <Link to={`/profile/${row.id}`} className={buttonVariants({ size: 'sm', variant: 'ghost' })}>
            <UserRound aria-hidden className="h-3.5 w-3.5" />
            Profile
          </Link>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setEditing(row);
              setDialogOpen(true);
            }}
          >
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Edit
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        icon={UserRound}
        tint="violet"
        title="Users"
        description="Control who can sign in, the role they hold, and the rounds they work."
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden className="h-4 w-4" />
            Add user
          </Button>
        }
      />

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search users"
        placeholder="Search by name or email…"
      >
        <FilterSelect
          label="Filter by status"
          value={filters.status}
          onChange={(event) => setFilter('status', event.target.value as UsersQuery['status'])}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </FilterSelect>

        <FilterSelect
          label="Filter by role"
          value={filters.roleId}
          onChange={(event) => setFilter('roleId', event.target.value as UsersQuery['roleId'])}
        >
          <option value="all">All roles</option>
          {(rolesQuery.data?.data ?? []).map((role) => (
            <option key={role.id} value={role.id}>
              {role.name}
            </option>
          ))}
        </FilterSelect>
      </ListToolbar>

      <DataTable
        columns={columns}
        rows={users.data?.data}
        rowKey={(row) => row.id}
        isPending={users.isPending}
        isError={users.isError}
        error={users.error}
        onRetry={() => void users.refetch()}
        loadingLabel="Loading users…"
        skeletonRows={6}
        stickyHeader
        scrollLabel="Users, scrollable"
        unit="users"
        meta={users.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No matching users' : 'No users yet',
          description: isFiltered ? 'Try a different search term or filter.' : 'Add a user so your team can sign in.',
          action: isFiltered ? undefined : (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add user
            </Button>
          ),
        }}
      />

      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {dialogOpen && (
        <UserFormDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          user={editing}
          isSelf={editing?.id === currentUser.id}
        />
      )}
    </Card>
  );
}
