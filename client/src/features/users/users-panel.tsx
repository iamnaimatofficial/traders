import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Search } from 'lucide-react';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateTime } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useCurrentUser } from '@/features/auth/session';
import { fetchUsers, usersQueryKey } from './users.api';
import type { ManagedUser, UsersQuery } from './users.api';
import { UserFormDialog } from './user-form-dialog';

const PAGE_SIZE = 10;

export function UsersPanel() {
  const currentUser = useCurrentUser();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<UsersQuery['status']>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  // Debounced so typing does not fire a request per keystroke.
  const debouncedSearch = useDebouncedValue(search, 300);

  const query: UsersQuery = { search: debouncedSearch, status, role: 'all', page, pageSize: PAGE_SIZE };

  const usersQuery = useQuery({
    queryKey: usersQueryKey(query),
    queryFn: ({ signal }) => fetchUsers(query, signal),
    // Keeps the previous page visible while the next one loads, so the table
    // does not collapse to a spinner on every filter change.
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (user: ManagedUser) => {
    setEditing(user);
    setDialogOpen(true);
  };

  const meta = usersQuery.data?.meta;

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

      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
        <div className="relative min-w-56 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            className="h-9 pl-9 text-sm"
            placeholder="Search by name or email…"
            aria-label="Search users"
          />
        </div>
        <Select
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as UsersQuery['status']);
            setPage(1);
          }}
          className="h-9 w-auto text-sm"
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </Select>
      </div>

      {usersQuery.isPending ? (
        <LoadingState label="Loading users…" />
      ) : usersQuery.isError ? (
        <ErrorState message={usersQuery.error.message} onRetry={() => void usersQuery.refetch()} />
      ) : usersQuery.data.data.length === 0 ? (
        <EmptyState
          title={debouncedSearch || status !== 'all' ? 'No matching users' : 'No users yet'}
          description={
            debouncedSearch || status !== 'all'
              ? 'Try a different search term or filter.'
              : 'Add a user so your team can sign in.'
          }
          action={
            !debouncedSearch && status === 'all' ? (
              <Button size="sm" onClick={openCreate}>
                <Plus aria-hidden className="h-4 w-4" />
                Add user
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Last sign-in</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {usersQuery.data.data.map((user) => (
                <tr key={user.id}>
                  <td>
                    <span className="block font-medium">
                      {user.name}
                      {user.id === currentUser.id && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                    </span>
                    <span className="block text-xs text-muted-foreground">{user.email}</span>
                  </td>
                  <td>{user.role === 'ADMIN' ? 'Administrator' : 'Staff'}</td>
                  <td>
                    <Badge tone={user.active ? 'success' : 'neutral'}>{user.active ? 'Active' : 'Inactive'}</Badge>
                  </td>
                  <td className="whitespace-nowrap text-muted-foreground">{formatDateTime(user.lastLoginAt)}</td>
                  <td className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => openEdit(user)}>
                      <Pencil aria-hidden className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {meta && meta.pageCount > 1 && (
        <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-3 text-sm">
          <p className="text-muted-foreground">
            Page {meta.page} of {meta.pageCount} · {meta.total} users
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={meta.page <= 1} onClick={() => setPage((current) => current - 1)}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={meta.page >= meta.pageCount}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      <UserFormDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        user={editing}
        isSelf={editing?.id === currentUser.id}
      />
    </Card>
  );
}
