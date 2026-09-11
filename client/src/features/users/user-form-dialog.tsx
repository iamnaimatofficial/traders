import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Route as RouteIcon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { ActiveToggle } from '@/components/ui/form-dialog';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { useSession } from '@/features/auth/session';
import { reportSessionEnded } from '@/features/auth/session-expiry';
import { fetchRoles, roleBooksOrders, rolesQueryKey } from '@/features/roles/roles.api';
import {
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
} from '@/features/recovery/recovery.api';
import type { RecoveryArea } from '@/features/recovery/recovery.api';
import { createUser, updateUser } from './users.api';
import type { ManagedUser } from './users.api';

/**
 * Create/edit dialog for a user.
 *
 * Password behaves differently in the two modes: required on create, optional
 * on edit where a blank field means "leave the current password alone". The
 * schema is built per mode so the rule is enforced, not merely documented.
 *
 * The role is chosen from the roles table rather than a fixed list, and the
 * area-route section appears only for a role that can book orders — decided by
 * the role's `orders.book` permission, never by its name, so a business that
 * renames Order Booker or adds a second field role keeps working.
 */
function buildSchema(mode: 'create' | 'edit') {
  const password =
    mode === 'create'
      ? z
          .string()
          .min(8, 'Password must be at least 8 characters.')
          .max(128, 'Password must be 128 characters or fewer.')
      : z
          .string()
          .max(128, 'Password must be 128 characters or fewer.')
          .refine((value) => value === '' || value.length >= 8, 'Password must be at least 8 characters.');

  return z.object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters.')
      .max(100, 'Name must be 100 characters or fewer.'),
    email: z.string().trim().min(1, 'Email address is required.').email('Enter a valid email address.'),
    password,
    roleId: z.string().min(1, 'Choose a role.'),
    routeIds: z.array(z.string()),
    active: z.boolean(),
  });
}

type UserFormValues = z.infer<ReturnType<typeof buildSchema>>;

const FIELDS = ['name', 'email', 'password', 'roleId', 'routeIds', 'active'] as const;

/** Order-independent comparison, so re-ticking the same boxes is not a change. */
function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const other = new Set(b);
  return a.every((value) => other.has(value));
}

export function UserFormDialog({
  open,
  onClose,
  user,
  isSelf,
  defaultName,
  defaultRoleId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Present when editing; absent when creating. */
  user: ManagedUser | null;
  isSelf: boolean;
  /** Prefills the name when opened from a search that found nobody. */
  defaultName?: string;
  /** Preselects a role — the sale screen opens this wanting an order booker. */
  defaultRoleId?: string;
  /**
   * Called with the newly created user, for a caller filling a field it is in
   * the middle of. Create only: an edit hands back a record the caller has.
   */
  onCreated?: (created: ManagedUser) => void;
}) {
  const mode = user ? 'edit' : 'create';
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [mustSignInAgain, setMustSignInAgain] = useState(false);

  // Only active roles can be assigned, which is what the server enforces too.
  // A user already holding a role that has since been retired keeps it until
  // somebody moves them.
  const rolesQuery = useQuery({
    queryKey: rolesQueryKey({ status: 'active', pageSize: 100 }),
    queryFn: ({ signal }) => fetchRoles({ search: '', status: 'active', page: 1, pageSize: 100 }, signal),
    enabled: open,
    staleTime: 60_000,
  });

  const roles = useMemo(() => rolesQuery.data?.data ?? [], [rolesQuery.data]);

  const form = useForm<UserFormValues>({
    resolver: zodResolver(buildSchema(mode)),
    defaultValues: { name: '', email: '', password: '', roleId: '', routeIds: [], active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      user
        ? {
            name: user.name,
            email: user.email,
            password: '',
            roleId: user.roleId,
            routeIds: user.routes.map((route) => route.id),
            active: user.active,
          }
        : {
            name: defaultName ?? '',
            email: '',
            password: '',
            roleId: defaultRoleId ?? '',
            routeIds: [],
            active: true,
          },
    );
  }, [open, user, defaultName, defaultRoleId, reset]);

  const selectedRoleId = form.watch('roleId');
  const selectedRoutes = form.watch('routeIds');
  const selectedRole = roles.find((role) => role.id === selectedRoleId);

  // The permission decides, not the name. Until the roles arrive, an existing
  // booker's own answer stands, so their assigned rounds are never briefly
  // hidden from the person editing them.
  const canBookOrders = selectedRole
    ? roleBooksOrders(selectedRole)
    : (user?.canBookOrders ?? false) && selectedRoleId === user?.roleId;

  const areasQuery = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    enabled: open && canBookOrders,
    staleTime: 60_000,
  });

  const applyServerErrors = useServerErrors<UserFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: UserFormValues) => {
      // A role that cannot book orders holds no routes. Clearing them here means
      // moving a booker to an office role in one save also releases their
      // rounds, rather than being refused with an error about a section the
      // form has already hidden.
      const routeIds = canBookOrders ? values.routeIds : [];

      if (!user) {
        return createUser({
          name: values.name,
          email: values.email,
          password: values.password,
          roleId: values.roleId,
          routeIds,
          active: values.active,
        });
      }
      // Only changed fields are sent, so an edit never rewrites a password or
      // a role the administrator did not touch.
      return updateUser(user.id, {
        ...(values.name === user.name ? {} : { name: values.name }),
        ...(values.email === user.email ? {} : { email: values.email }),
        ...(values.roleId === user.roleId ? {} : { roleId: values.roleId }),
        ...(sameSet(routeIds, user.routes.map((route) => route.id)) ? {} : { routeIds }),
        ...(values.active === user.active ? {} : { active: values.active }),
        ...(values.password === '' ? {} : { password: values.password }),
      });
    },
    onSuccess: async (saved, values) => {
      // Changing your own email, password or role ends every session you hold —
      // the server bumps `tokenVersion` and issues no replacement cookie, so the
      // session this tab is using died the moment the save succeeded.
      //
      // Nothing may be refetched in that case: the next request would 401 and
      // bounce the user to the sign-in screen with no explanation of what they
      // had just done. The dialog says it plainly instead, and signs them out
      // when they acknowledge it.
      const endsThisSession =
        isSelf && (values.password !== '' || values.email !== user?.email || values.roleId !== user?.roleId);

      if (endsThisSession) {
        setMustSignInAgain(true);
        return;
      }

      await queryClient.invalidateQueries({ queryKey: ['users'] });
      // A round may have moved between people, so anything listing areas is stale.
      await queryClient.invalidateQueries({ queryKey: ['recovery-areas'] });
      if (!user) onCreated?.(saved);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const noChanges = mode === 'edit' && !form.formState.isDirty;

  // Replaces the form rather than stacking a second dialog over it: the edit is
  // already saved, so there is nothing left to go back to.
  if (mustSignInAgain) {
    return <ReauthNotice />;
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={user ? `Edit ${user.name}` : 'Add user'}
      description={
        user
          ? 'Changing the password or access ends this user’s active sessions.'
          : 'The new user can sign in as soon as you save.'
      }
    >
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
      >
        <div className="grid gap-5 p-5 md:grid-cols-2">
          <Field label="Full name" required error={form.formState.errors.name?.message}>
            {(controlProps) => <Input {...controlProps} autoComplete="name" {...form.register('name')} />}
          </Field>

          <Field label="Email address" required error={form.formState.errors.email?.message}>
            {(controlProps) => <Input {...controlProps} type="email" autoComplete="off" {...form.register('email')} />}
          </Field>

          <Field
            label="Password"
            required={mode === 'create'}
            description={mode === 'edit' ? 'Leave blank to keep the current password.' : 'At least 8 characters.'}
            error={form.formState.errors.password?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('password')} />
            )}
          </Field>

          <Field
            label="Role"
            required
            description={
              isSelf ? 'You cannot change your own role.' : (selectedRole?.description ?? 'Decides what this user may do.')
            }
            error={form.formState.errors.roleId?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} disabled={isSelf || rolesQuery.isPending} {...form.register('roleId')}>
                <option value="">{rolesQuery.isPending ? 'Loading roles…' : 'Choose a role…'}</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
                {/* A role retired since this user was put into it still names
                    itself, rather than leaving the picker looking empty. */}
                {user && !roles.some((role) => role.id === user.roleId) && (
                  <option value={user.roleId}>{user.role.name} (inactive)</option>
                )}
              </Select>
            )}
          </Field>

          {canBookOrders && (
            <RouteAssignment
              areas={areasQuery.data ?? []}
              loading={areasQuery.isPending}
              selected={selectedRoutes}
              onToggle={(areaId, checked) =>
                form.setValue(
                  'routeIds',
                  checked ? [...selectedRoutes, areaId] : selectedRoutes.filter((id) => id !== areaId),
                  { shouldDirty: true },
                )
              }
              error={form.formState.errors.routeIds?.message}
            />
          )}

          <ActiveToggle
            register={form.register('active')}
            disabled={isSelf}
            hint={isSelf ? 'You cannot deactivate your own account.' : 'Inactive users cannot sign in.'}
          />

          {formError && (
            <div className="md:col-span-2">
              <FormAlert>{formError}</FormAlert>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={noChanges}>
            {mutation.isPending ? 'Saving…' : user ? 'Save changes' : 'Create user'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * The rounds an order booker works.
 *
 * A checkbox list rather than a multi-select: there are rarely more than a
 * dozen rounds, each needs its day beside it to be recognisable, and a native
 * multi-select is the control users most reliably get wrong.
 *
 * A round already worked by somebody else is not listed as unavailable here —
 * the server refuses it by name, which is a better message than a disabled box
 * with no explanation, and it cannot go stale between render and save.
 */
function RouteAssignment({
  areas,
  loading,
  selected,
  onToggle,
  error,
}: {
  areas: RecoveryArea[];
  loading: boolean;
  selected: string[];
  onToggle: (areaId: string, checked: boolean) => void;
  error?: string;
}) {
  return (
    <fieldset className="grid gap-2 rounded-lg border border-border p-4 md:col-span-2">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-foreground">
        <RouteIcon aria-hidden className="h-4 w-4" />
        Area routes
      </legend>
      <p className="text-xs text-muted-foreground">
        The rounds this booker works. A round belongs to one booker at a time, so an area already assigned to somebody
        else has to be released from their account first.
      </p>

      {loading ? (
        <p className="py-2 text-sm text-muted-foreground">Loading routes…</p>
      ) : areas.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          No active recovery areas yet. Create one under Settings → Recovery areas before assigning a round.
        </p>
      ) : (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {areas.map((area) => (
            <label key={area.id} className="flex items-center gap-2.5 rounded-md px-1 py-1 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input accent-primary"
                checked={selected.includes(area.id)}
                onChange={(event) => onToggle(area.id, event.target.checked)}
              />
              <span className="font-medium text-foreground">{area.name}</span>
              <span className="text-xs text-muted-foreground">{ROUTE_DAY_LABELS[area.routeDay]}</span>
            </label>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Shown after a user changes their own sign-in details.
 *
 * The save succeeded and the session it was made with no longer exists, so this
 * is not a question — there is no "cancel" that gets the session back. It states
 * what happened and does the one thing left to do.
 *
 * Not dismissible: Escape and the backdrop are both inert, because leaving the
 * dialog would drop the user onto a screen whose every request now fails.
 */
function ReauthNotice() {
  const { signOut } = useSession();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);

  const finish = async () => {
    setLeaving(true);
    try {
      await signOut();
    } catch {
      // The cookie is already worthless; the cache is cleared either way, so a
      // failed logout call must not strand the user in this dialog.
    }
    // Reported after signing out: the logout request can itself answer 401 and
    // record the generic "expired" reason, and this one is more accurate.
    reportSessionEnded({ reason: 'credentials-changed' });
    navigate('/login', { replace: true });
  };

  return (
    <Dialog
      open
      onClose={() => {
        /* Deliberately inert — the only way out is to sign in again. */
      }}
      title="Sign in again"
      description="Your sign-in details were changed, which ends every session on this account."
    >
      <div className="p-5">
        <Callout tone="warning">
          The change has been saved. This session ended with it, so you need to sign in with your new details to carry
          on.
        </Callout>
      </div>

      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button onClick={() => void finish()} loading={leaving}>
          <LogOut aria-hidden className="h-4 w-4" />
          {leaving ? 'Signing out…' : 'Sign in again'}
        </Button>
      </div>
    </Dialog>
  );
}
