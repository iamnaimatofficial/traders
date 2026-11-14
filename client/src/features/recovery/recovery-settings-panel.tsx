import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Route } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatDateTime } from '@/lib/format';
import { fetchRecoverySettings, recoverySettingsQueryKey, updateRecoverySettings } from './recovery-settings.api';
import type { RecoverySettings } from './recovery-settings.api';
import { joinDays, recoveryFormSchema, reminderDays } from './recovery-settings.schema';
import type { RecoveryFormValues } from './recovery-settings.schema';

const FIELDS = ['agreedDays', 'reminder2Day', 'repeatEveryDays', 'maxReminders', 'warningDay'] as const;

/** Only to give the form a shape before the settings arrive; the form is reset to the server's values. */
const PLACEHOLDER_VALUES: RecoveryFormValues = {
  agreedDays: 7,
  reminder2Day: 15,
  repeatEveryDays: 4,
  maxReminders: 6,
  warningDay: 21,
};

const toFormValues = (settings: RecoverySettings): RecoveryFormValues => ({
  agreedDays: settings.agreedDays,
  reminder2Day: settings.reminder2Day,
  repeatEveryDays: settings.repeatEveryDays,
  maxReminders: settings.maxReminders,
  warningDay: settings.warningDay,
});

/**
 * Settings → Recovery: when a customer counts as late, when each reminder goes out,
 * and when the account becomes a warning.
 *
 * These apply with WhatsApp off as well: the late and warning labels shown in the app
 * are worded from the same numbers. The server checks the rules that tie two numbers
 * together on the values as they will be after the save; the form checks them on what
 * is typed, and shows the server's message against the right box if it still refuses.
 */
export function RecoverySettingsPanel() {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const query = useQuery({
    queryKey: recoverySettingsQueryKey,
    queryFn: ({ signal }) => fetchRecoverySettings(signal),
  });

  const form = useForm<RecoveryFormValues>({
    resolver: zodResolver(recoveryFormSchema),
    defaultValues: PLACEHOLDER_VALUES,
  });

  const { reset } = form;
  useEffect(() => {
    if (query.data) reset(toFormValues(query.data));
  }, [query.data, reset]);

  const applyServerErrors = useServerErrors<RecoveryFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: updateRecoverySettings,
    onSuccess: (settings) => {
      queryClient.setQueryData(recoverySettingsQueryKey, settings);
      reset(toFormValues(settings));
      setSaved(true);
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  // The line under the boxes follows what is typed, before anything is saved.
  const days = reminderDays(useWatch({ control: form.control }));

  if (query.isPending) return <LoadingState label="Loading recovery settings…" />;
  if (query.isError) {
    return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  }

  const errors = form.formState.errors;

  return (
    <Card className="max-w-3xl">
      <CardHeader
        icon={Route}
        tint="amber"
        title="Recovery reminders"
        description="When a customer counts as late, when they are reminded, and when the account becomes a warning. These apply even with WhatsApp off."
      />
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          setSaved(false);
          mutation.mutate(values);
        })}
      >
        <CardBody className="grid grid-cols-1 gap-5">
          <div className="grid grid-cols-1 gap-6">
            <Field
              layout="row"
              label="Agreed payment days"
              required
              description="Days after an invoice before the customer counts as late."
              error={errors.agreedDays?.message}
            >
              {(controlProps) => <Input {...controlProps} type="number" inputMode="numeric" {...form.register('agreedDays')} />}
            </Field>

            <Field
              layout="row"
              label="Reminder 2 on day"
              required
              description="The day the second reminder goes out, counted from the invoice."
              error={errors.reminder2Day?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} type="number" inputMode="numeric" {...form.register('reminder2Day')} />
              )}
            </Field>

            <Field
              layout="row"
              label="Then remind every (days)"
              required
              description="Days between reminders after the second."
              error={errors.repeatEveryDays?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} type="number" inputMode="numeric" {...form.register('repeatEveryDays')} />
              )}
            </Field>

            <Field
              layout="row"
              label="Most reminders"
              required
              description="The most reminders one overdue amount gets."
              error={errors.maxReminders?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} type="number" inputMode="numeric" {...form.register('maxReminders')} />
              )}
            </Field>

            <Field
              layout="row"
              label="Warning from day"
              required
              description="The day the account is shown as a warning."
              error={errors.warningDay?.message}
            >
              {(controlProps) => <Input {...controlProps} type="number" inputMode="numeric" {...form.register('warningDay')} />}
            </Field>
          </div>

          {days && <p className="text-sm text-muted-foreground">Reminders go on days {joinDays(days)}.</p>}

          {formError && <FormAlert>{formError}</FormAlert>}
        </CardBody>

        <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-4">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {saved && !form.formState.isDirty ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-success">
                <Check aria-hidden className="h-3.5 w-3.5" /> Settings saved
              </span>
            ) : query.data.updatedAt ? (
              `Last updated ${formatDateTime(query.data.updatedAt)}${query.data.updatedByName ? ` by ${query.data.updatedByName}` : ''}`
            ) : (
              'Not changed yet — the usual numbers apply.'
            )}
          </p>
          <Button type="submit" loading={mutation.isPending} disabled={!form.formState.isDirty}>
            {mutation.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
