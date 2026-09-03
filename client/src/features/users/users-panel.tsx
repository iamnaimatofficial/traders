import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatDateTime } from '@/lib/format';
import { useCurrentUser } from '@/features/auth/session';
import { fetchUsers, usersQueryKey } from './users.api';
import type { ManagedUser, UsersQuery } from './users.api';
import { UserFormDialog } from './user-form-dialog';

const PAGE_SIZE = 10;

export function UsersPanel() {
  const currentUser = useCurrentUser();
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as UsersQuery['status'],
  });

  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: UsersQuery = {
    search: debouncedSearch,
    status: filters.status,
    role: 'all',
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
        <>
          <span className="block font-medium">
            {row.name}
            {row.id === currentUser.id && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
          </span>
          <span className="block text-xs text-muted-foreground">{row.email}</span>
        </>
      ),
    },
    {
      key: 'role',
      priority: 2,
      header: 'Role',
      render: (row) => (row.role === 'ADMIN' ? 'Administrator' : 'Staff'),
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
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Users"
        description="Control who can sign in and what they are allowed to do."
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
