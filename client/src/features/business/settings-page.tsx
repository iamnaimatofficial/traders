import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Tabs } from '@/components/ui/tabs';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { changePassword } from '@/features/auth/auth.api';
import { changePasswordFormSchema } from '@/features/auth/auth.schema';
import type { ChangePasswordFormValues } from '@/features/auth/auth.schema';
import { UsersPanel } from '@/features/users/users-panel';
import { RolesPanel } from '@/features/roles/roles-panel';
import { CategoriesPanel } from '@/features/categories/categories-panel';
import { CustomerTypesPanel } from '@/features/customer-types/customer-types-panel';
import { UnitsPanel } from '@/features/units/units-panel';
import { ExpenseCategoriesPanel } from '@/features/expenses/expense-categories-panel';
import { PaymentMethodsPanel } from '@/features/payment-methods/payment-methods-panel';
import { BankAccountsPanel } from '@/features/bank-accounts/bank-accounts-panel';
import { RecoveryAreasPanel } from '@/features/recovery/recovery-areas-panel';
import { RecoverySettingsPanel } from '@/features/recovery/recovery-settings-panel';
import { WhatsAppPanel } from '@/features/whatsapp/whatsapp-panel';
import { useWhatsAppStatus } from '@/features/whatsapp/use-whatsapp-status';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import { BusinessSettingsForm } from './business-settings-form';

type Tab = 'business' | 'reference' | 'users' | 'roles' | 'recovery' | 'whatsapp' | 'security';

/**
 * Which permission each section needs.
 *
 * The tabs are built from what the signed-in user may actually do, so a role
 * granted only reference-data management reaches Settings and sees exactly the
 * one panel it can use — rather than four tabs, three of which answer 403.
 * "Your account" is always present: changing your own password needs no
 * permission beyond being signed in.
 */
const TABS: { id: Tab; label: string; needs?: Permission }[] = [
  { id: 'business', label: 'Business', needs: PERMISSIONS.BUSINESS_MANAGE },
  { id: 'reference', label: 'Reference data', needs: PERMISSIONS.REFERENCE_MANAGE },
  { id: 'users', label: 'Users', needs: PERMISSIONS.USERS_MANAGE },
  { id: 'roles', label: 'Roles', needs: PERMISSIONS.ROLES_MANAGE },
  { id: 'recovery', label: 'Recovery', needs: PERMISSIONS.BUSINESS_MANAGE },
  { id: 'whatsapp', label: 'WhatsApp', needs: PERMISSIONS.WHATSAPP_MANAGE },
  { id: 'security', label: 'Your account' },
];

/** Settings: business identity, reference data, access administration and own password. */
export function SettingsPage() {
  const { can } = useSession();
  const canManageBusiness = can(PERMISSIONS.BUSINESS_MANAGE);
  // WhatsApp is off unless the server it runs on switches it on, so its tab is
  // shown only once the server has said so. Asked only of someone who could use it.
  const canManageWhatsApp = can(PERMISSIONS.WHATSAPP_MANAGE);
  const whatsapp = useWhatsAppStatus({ enabled: canManageWhatsApp });
  const whatsappOn = canManageWhatsApp && whatsapp.data?.enabled === true;
  const tabs = TABS.filter((entry) => (entry.id === 'whatsapp' ? whatsappOn : !entry.needs || can(entry.needs)));
  const [tab, setTab] = useState<Tab>(() => tabs[0]?.id ?? 'security');

  return (
    <>
      <PageHeading
        title="Settings"
        description="Business identity, reference data, user access and your own account."
      />

      <Tabs label="Settings sections" tabs={tabs} value={tab} onChange={setTab}>
        {tab === 'business' && <BusinessSettingsForm />}
        {tab === 'reference' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
            <CategoriesPanel />
            <CustomerTypesPanel />
            <UnitsPanel />
            <ExpenseCategoriesPanel />
            <PaymentMethodsPanel />
            {/* Reference data is open to whoever manages it, but a shop's bank accounts are
                business configuration: customers are told to pay into them. */}
            {canManageBusiness && <BankAccountsPanel />}
            <RecoveryAreasPanel />
          </div>
        )}
        {tab === 'users' && <UsersPanel />}
        {tab === 'roles' && <RolesPanel />}
        {tab === 'recovery' && <RecoverySettingsPanel />}
        {tab === 'whatsapp' && <WhatsAppPanel />}
        {tab === 'security' && <ChangePasswordCard />}
      </Tabs>
    </>
  );
}

const FIELDS = ['currentPassword', 'newPassword', 'confirmPassword'] as const;

function ChangePasswordCard() {
  const [formError, setFormError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  const form = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const applyServerErrors = useServerErrors<ChangePasswordFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: ChangePasswordFormValues) =>
      changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      }),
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
        <CardBody className="grid grid-cols-1 gap-5">
          <Field label="Current password" required error={form.formState.errors.currentPassword?.message}>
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

        <div className="flex justify-end border-t border-border px-5 py-4">
          <Button type="submit" loading={mutation.isPending}>
            {mutation.isPending ? 'Updating…' : 'Update password'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
