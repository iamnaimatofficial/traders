import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { ActiveToggle } from '@/components/ui/form-dialog';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { useSession } from '@/features/auth/session';
import { reportSessionEnded } from '@/features/auth/session-expiry';
import { createUser, updateUser } from './users.api';
import type { ManagedUser } from './users.api';

/**
 * Create/edit dialog for a user.
 *
 * Password behaves differently in the two modes: required on create, optional
 * on edit where a blank field means "leave the current password alone". The
 * schema is built per mode so the rule is enforced, not merely documented.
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
    role: z.enum(['ADMIN', 'STAFF'], {
      errorMap: () => ({ message: 'Choose a role.' }),
    }),
    active: z.boolean(),
  });
}

type UserFormValues = z.infer<ReturnType<typeof buildSchema>>;

const FIELDS = ['name', 'email', 'password', 'role', 'active'] as const;

export function UserFormDialog({
  open,
  onClose,
  user,
  isSelf,
}: {
  open: boolean;
  onClose: () => void;
  /** Present when editing; absent when creating. */
  user: ManagedUser | null;
  isSelf: boolean;
}) {
  const mode = user ? 'edit' : 'create';
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [mustSignInAgain, setMustSignInAgain] = useState(false);

  const form = useForm<UserFormValues>({
    resolver: zodResolver(buildSchema(mode)),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      role: 'STAFF',
      active: true,
    },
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
            role: user.role,
            active: user.active,
          }
        : { name: '', email: '', password: '', role: 'STAFF', active: true },
    );
  }, [open, user, reset]);

  const applyServerErrors = useServerErrors<UserFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: UserFormValues) => {
      if (!user) {
        return createUser({
          name: values.name,
          email: values.email,
          password: values.password,
          role: values.role,
          active: values.active,
        });
      }
      // Only changed fields are sent, so an edit never rewrites a password or
      // a role the administrator did not touch.
      return updateUser(user.id, {
        ...(values.name === user.name ? {} : { name: values.name }),
        ...(values.email === user.email ? {} : { email: values.email }),
        ...(values.role === user.role ? {} : { role: values.role }),
        ...(values.active === user.active ? {} : { active: values.active }),
        ...(values.password === '' ? {} : { password: values.password }),
      });
    },
    onSuccess: async (_saved, values) => {
      // Changing your own email, password or role ends every session you hold —
      // the server bumps `tokenVersion` and issues no replacement cookie, so the
      // session this tab is using died the moment the save succeeded.
      //
      // Nothing may be refetched in that case: the next request would 401 and
      // bounce the user to the sign-in screen with no explanation of what they
      // had just done. The dialog says it plainly instead, and signs them out
      // when they acknowledge it.
      const endsThisSession =
        isSelf && (values.password !== '' || values.email !== user?.email || values.role !== user?.role);

      if (endsThisSession) {
        setMustSignInAgain(true);
        return;
      }

      await queryClient.invalidateQueries({ queryKey: ['users'] });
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
            description={isSelf ? 'You cannot change your own role.' : undefined}
            error={form.formState.errors.role?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} disabled={isSelf} {...form.register('role')}>
                <option value="STAFF">Staff</option>
                <option value="ADMIN">Administrator</option>
              </Select>
            )}
          </Field>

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
