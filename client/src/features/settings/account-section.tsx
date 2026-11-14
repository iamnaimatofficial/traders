import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Check, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { changePassword } from '@/features/auth/auth.api';
import { changePasswordFormSchema } from '@/features/auth/auth.schema';
import type { ChangePasswordFormValues } from '@/features/auth/auth.schema';
import { useSession } from '@/features/auth/session';

const FIELDS = ['currentPassword', 'newPassword', 'confirmPassword'] as const;

/** Password and sign-in: the one section every signed-in person has. */
export function AccountSection() {
  const { user } = useSession();
  const [formError, setFormError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  const form = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const applyServerErrors = useServerErrors<ChangePasswordFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: ChangePasswordFormValues) =>
      changePassword({ currentPassword: values.currentPassword, newPassword: values.newPassword }),
    onSuccess: () => {
      form.reset();
      setSucceeded(true);
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <Card className="max-w-3xl">
      <CardHeader
        icon={KeyRound}
        tint="navy"
        title="Change your password"
        description="Signing in elsewhere will be required again — every other session for your account is ended."
        meta={
          user && (
            <span className="text-caption text-ink-muted">
              Signed in as <span className="font-semibold text-ink">{user.name}</span>
            </span>
          )
        }
      />
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          setSucceeded(false);
          mutation.mutate(values);
        })}
      >
        <CardBody className="grid grid-cols-1 gap-6">
          <Field layout="row" label="Current password" required error={form.formState.errors.currentPassword?.message}>
            {(controlProps) => (
              <Input
                {...controlProps}
                type="password"
                autoComplete="current-password"
                {...form.register('currentPassword')}
              />
            )}
          </Field>

          <Field
            layout="row"
            label="New password"
            required
            description="At least 8 characters."
            error={form.formState.errors.newPassword?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('newPassword')} />
            )}
          </Field>

          <Field layout="row" label="Confirm new password" required error={form.formState.errors.confirmPassword?.message}>
            {(controlProps) => (
              <Input
                {...controlProps}
                type="password"
                autoComplete="new-password"
                {...form.register('confirmPassword')}
              />
            )}
          </Field>

          {formError && <FormAlert>{formError}</FormAlert>}

          {succeeded && (
            <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
              <Check aria-hidden className="h-4 w-4" /> Your password has been changed.
            </p>
          )}
        </CardBody>

        <div className="flex justify-end border-t border-line-subtle px-5 py-4">
          <Button type="submit" loading={mutation.isPending}>
            {mutation.isPending ? 'Updating…' : 'Update password'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
