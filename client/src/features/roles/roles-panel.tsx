import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pencil, Plus, ShieldCheck } from 'lucide-react';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FilterSelect } from '@/components/ui/toolbar';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { fetchRoles, rolesQueryKey } from './roles.api';
import type { Role, RolesQuery } from './roles.api';
import { RoleFormDialog } from './role-form-dialog';

const PAGE_SIZE = 10;

/**
 * Roles: what the business calls its jobs, and what each may do.
 *
 * Roles are rows, not code. A shop can add a Storekeeper or a second field role
 * and nothing in the application needs to be told about it — every gate in the
 * API asks about permissions, and this screen is where permissions are handed
 * out.
 *
 * Roles are never deleted, only retired. A user references the role they hold,
 * so removing one would either orphan people or rewrite who they were.
 */
export function RolesPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as RolesQuery['status'],
  });

  const [editing, setEditing] = useState<Role | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: RolesQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const roles = useQuery({
    queryKey: rolesQueryKey(query),
    queryFn: ({ signal }) => fetchRoles(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Role>[] = [
    {
      key: 'name',
      header: 'Role',
      render: (row) => (
        <>
          <span className="block font-medium">
            {row.name}
            {row.system && <span className="ml-2 text-xs text-muted-foreground">(built in)</span>}
          </span>
          {row.description && <span className="block text-caption text-ink-muted">{row.description}</span>}
        </>
      ),
    },
    {
      key: 'permissions',
      priority: 2,
      header: 'Permissions',
      align: 'center',
      // A count, not a list: twenty-five keys is not something to read in a
      // table cell, and the dialog shows every one of them with its meaning.
      render: (row) => (row.permissionsLocked ? 'All' : row.permissions.length),
    },
    {
      key: 'userCount',
      priority: 3,
      header: 'Users',
      align: 'center',
      className: 'text-muted-foreground',
      render: (row) => row.userCount,
    },
    {
      key: 'status',
      align: 'center',
      header: 'Status',
      render: (row) => <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Retired'}</Badge>,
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
        icon={ShieldCheck}
        tint="violet"
        title="Roles"
        description="What each job in the business is allowed to do. Assign one to a user under Users."
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden className="h-4 w-4" />
            Add role
          </Button>
        }
      />

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search roles"
        placeholder="Search by name or description…"
      >
        <FilterSelect
          label="Filter by status"
          value={filters.status}
          onChange={(event) => setFilter('status', event.target.value as RolesQuery['status'])}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Retired only</option>
        </FilterSelect>
      </ListToolbar>

      <DataTable
        columns={columns}
        rows={roles.data?.data}
        rowKey={(row) => row.id}
        isPending={roles.isPending}
        isError={roles.isError}
        error={roles.error}
        onRetry={() => void roles.refetch()}
        loadingLabel="Loading roles…"
        skeletonRows={4}
        stickyHeader
        scrollLabel="Roles, scrollable"
        unit="roles"
        meta={roles.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No matching roles' : 'No roles yet',
          description: isFiltered
            ? 'Try a different search term or filter.'
            : 'Add a role to describe what a job in your business may do.',
          action: isFiltered ? undefined : (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add role
            </Button>
          ),
        }}
      />

      {/* Mounted only while open, so each session starts from clean state. */}
      {dialogOpen && <RoleFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} role={editing} />}
    </Card>
  );
}
