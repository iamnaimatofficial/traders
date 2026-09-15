import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { ActiveToggle } from '@/components/ui/form-dialog';
import { Field, FormAlert, Input, Textarea } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import {
  createRole,
  fetchPermissionCatalogue,
  permissionCatalogueQueryKey,
  updateRole,
} from './roles.api';
import type { PermissionGroup, Role } from './roles.api';

/**
 * Create/edit dialog for a role.
 *
 * A role is a name and a set of permissions. The permissions themselves come
 * from the server rather than being listed here: they are the things the API
 * actually checks, so the only trustworthy catalogue is the one the API ships.
 *
 * Two rules the form has to show rather than merely obey:
 *  - Administrator's permissions are fixed at everything. It is the way back in
 *    when a custom role turns out wrong, so it cannot itself be broken.
 *  - a system role cannot be deactivated, for the same reason.
 */
const roleFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters.')
    .max(60, 'Name must be 60 characters or fewer.'),
  description: z.string().trim().max(200, 'Description must be 200 characters or fewer.'),
  permissions: z.array(z.string()).min(1, 'A role that can do nothing is of no use. Choose at least one permission.'),
  active: z.boolean(),
});

type RoleFormValues = z.infer<typeof roleFormSchema>;

const FIELDS = ['name', 'description', 'permissions', 'active'] as const;

export function RoleFormDialog({
  open,
  onClose,
  role,
}: {
  open: boolean;
  onClose: () => void;
  /** Present when editing; absent when creating. */
  role: Role | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const catalogue = useQuery({
    queryKey: permissionCatalogueQueryKey,
    queryFn: ({ signal }) => fetchPermissionCatalogue(signal),
    enabled: open,
    // The catalogue only changes when the application itself does.
    staleTime: Infinity,
  });

  const form = useForm<RoleFormValues>({
    resolver: zodResolver(roleFormSchema),
    defaultValues: { name: '', description: '', permissions: [], active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      role
        ? {
            name: role.name,
            description: role.description ?? '',
            permissions: role.permissions,
            active: role.active,
          }
        : { name: '', description: '', permissions: [], active: true },
    );
  }, [open, role, reset]);

  const applyServerErrors = useServerErrors<RoleFormValues>(form.setError, FIELDS);
  const selected = form.watch('permissions');

  const mutation = useMutation({
    mutationFn: (values: RoleFormValues) => {
      const description = values.description === '' ? null : values.description;

      if (!role) {
        return createRole({
          name: values.name,
          description,
          permissions: values.permissions,
          active: values.active,
        });
      }
      return updateRole(role.id, {
        ...(values.name === role.name ? {} : { name: values.name }),
        ...(description === (role.description ?? null) ? {} : { description }),
        // Administrator's grants are not editable, so they are never sent —
        // the server would refuse the change and the user would be told off
        // for something the form did on its own.
        ...(role.permissionsLocked ? {} : { permissions: values.permissions }),
        ...(values.active === role.active ? {} : { active: values.active }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      // A permission change alters what every holder may do, including possibly
      // the person making the change.
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const locked = role?.permissionsLocked ?? false;
  const noChanges = role !== null && !form.formState.isDirty;

  const toggle = (key: string, checked: boolean) =>
    form.setValue('permissions', checked ? [...selected, key] : selected.filter((value) => value !== key), {
      shouldDirty: true,
      shouldValidate: true,
    });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={role ? `Edit ${role.name}` : 'Add role'}
      description={
        role
          ? 'Changing what a role may do takes effect on its holders’ next request.'
          : 'Choose what this role may do. You can change it later.'
      }
    >
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
      >
        <div className="grid grid-cols-1 gap-5 p-5">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <Field label="Name" required error={form.formState.errors.name?.message}>
              {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('name')} />}
            </Field>

            <Field
              label="Description"
              description="What this role is for, in a line."
              error={form.formState.errors.description?.message}
            >
              {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('description')} />}
            </Field>
          </div>

          {locked && (
            <Callout tone="info">
              The Administrator role always holds every permission. It is the way back in if another role turns out to
              be wrong, so what it may do cannot be narrowed.
            </Callout>
          )}

          {catalogue.isPending ? (
            <p className="text-sm text-muted-foreground">Loading permissions…</p>
          ) : catalogue.isError ? (
            <FormAlert>Could not load the permission list. Close the dialog and try again.</FormAlert>
          ) : (
            <PermissionPicker
              groups={catalogue.data ?? []}
              selected={locked ? allKeys(catalogue.data ?? []) : selected}
              disabled={locked}
              onToggle={toggle}
              error={form.formState.errors.permissions?.message}
            />
          )}

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <ActiveToggle
              register={form.register('active')}
              disabled={role?.system ?? false}
              hint={
                role?.system
                  ? 'A role that ships with the system cannot be retired.'
                  : 'A retired role keeps its holders but cannot be assigned to anyone new.'
              }
            />
          </div>

          {role && role.userCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {role.userCount === 1 ? '1 user holds' : `${role.userCount} users hold`} this role. Saving signs them out,
              so their next request is authorised against what you just chose.
            </p>
          )}

          {formError && <FormAlert>{formError}</FormAlert>}
        </div>

        <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={noChanges}>
            {mutation.isPending ? 'Saving…' : role ? 'Save changes' : 'Create role'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function allKeys(groups: PermissionGroup[]): string[] {
  return groups.flatMap((group) => group.permissions.map((permission) => permission.key));
}

/**
 * The permission catalogue as checkboxes, grouped the way the server groups it.
 *
 * Each permission carries its own sentence of explanation. Twenty-five keys
 * named like `recovery.areas.manage` are unreadable on their own, and an
 * administrator deciding what a new role may do is exactly the person who
 * cannot be expected to know what the key means.
 */
function PermissionPicker({
  groups,
  selected,
  disabled,
  onToggle,
  error,
}: {
  groups: PermissionGroup[];
  selected: string[];
  disabled: boolean;
  onToggle: (key: string, checked: boolean) => void;
  error?: string;
}) {
  const held = new Set(selected);

  return (
    <fieldset className="grid grid-cols-1 gap-4">
      <legend className="text-sm font-medium text-foreground">Permissions</legend>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {groups.map((group) => (
          <div key={group.group} className="grid grid-cols-1 gap-2 rounded-lg border border-border p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.group}</h3>
            <div className="grid grid-cols-1 gap-2.5">
              {group.permissions.map((permission) => (
                <label key={permission.key} className="grid grid-cols-[auto_1fr] items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-input accent-primary disabled:opacity-50"
                    checked={held.has(permission.key)}
                    disabled={disabled}
                    onChange={(event) => onToggle(permission.key, event.target.checked)}
                  />
                  <span>
                    <span className="block font-medium text-foreground">{permission.label}</span>
                    <span className="block text-xs text-muted-foreground">{permission.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
