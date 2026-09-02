import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useServerErrors } from '@/lib/use-server-errors';
import { changePassword } from '@/features/auth/auth.api';
import { changePasswordFormSchema } from '@/features/auth/auth.schema';
import type { ChangePasswordFormValues } from '@/features/auth/auth.schema';
import { UsersPanel } from '@/features/users/users-panel';
import { CategoriesPanel } from '@/features/categories/categories-panel';
import { CustomerTypesPanel } from '@/features/customer-types/customer-types-panel';
import { BusinessSettingsForm } from './business-settings-form';

type Tab = 'business' | 'reference' | 'users' | 'security';

const TABS: { id: Tab; label: string }[] = [
  { id: 'business', label: 'Business' },
  { id: 'reference', label: 'Reference data' },
  { id: 'users', label: 'Users' },
  { id: 'security', label: 'Your account' },
];

/** Administrator settings: business identity, user administration and own password. */
export function SettingsPage() {
  const [tab, setTab] = useState<Tab>('business');

  return (
    <>
      <PageHeading
        title="Settings"
        description="Business identity, reference data, user access and your own account."
      />

      <div role="tablist" aria-label="Settings sections" className="mb-6 flex gap-1 border-b border-border">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            onClick={() => setTab(id)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition',
              tab === id
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'business' && <BusinessSettingsForm />}
        {tab === 'reference' && (
          <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            <CategoriesPanel />
            <CustomerTypesPanel />
          </div>
        )}
        {tab === 'users' && <UsersPanel />}
        {tab === 'security' && <ChangePasswordCard />}
      </div>
    </>
  );
}

const FIELDS = ['currentPassword', 'newPassword', 'confirmPassword'] as const;

function ChangePasswordCard() {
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
    <Card className="max-w-2xl">
      <CardHeader
        title="Change your password"
        description="Signing in elsewhere will be required again — every other session for your account is ended."
      />
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          setSucceeded(false);
          mutation.mutate(values);
        })}
      >
        <CardBody className="grid gap-5">
          <Field label="Current password" required error={form.formState.errors.currentPassword?.message}>
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="current-password" {...form.register('currentPassword')} />
            )}
          </Field>

          <Field
            label="New password"
            required
            description="At least 8 characters."
            error={form.formState.errors.newPassword?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('newPassword')} />
            )}
          </Field>

          <Field label="Confirm new password" required error={form.formState.errors.confirmPassword?.message}>
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('confirmPassword')} />
            )}
          </Field>

          {formError && <FormAlert>{formError}</FormAlert>}

          {succeeded && (
            <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
              <Check aria-hidden className="h-4 w-4" /> Your password has been changed.
            </p>
          )}
        </CardBody>

        <div className="flex justify-end border-t border-border px-5 py-4">
          <Button type="submit" loading={mutation.isPending}>
            {mutation.isPending ? 'Updating…' : 'Update password'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
