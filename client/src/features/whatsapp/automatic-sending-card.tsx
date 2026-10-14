import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { formatDateTime } from '@/lib/format';
import { fetchWhatsAppSettings, updateWhatsAppSettings, whatsAppSettingsQueryKey } from './whatsapp.api';
import type { ReminderFrequency, WhatsAppSettings } from './whatsapp.api';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTH_DAYS = Array.from({ length: 28 }, (_, index) => index + 1);

const ordinal = (value: number) => {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[value % 10] ?? 'th'}`;
};

/** What the chosen schedule will actually send, in a sentence. */
function describeSchedule(settings: WhatsAppSettings): string {
  switch (settings.reminderFrequency) {
    case 'DAILY':
      return 'Every day, a short text with what the customer owes.';
    case 'WEEKLY':
      return `Every ${WEEKDAYS[settings.reminderWeekday] ?? 'Saturday'}, one message with the balance and a PDF statement of the last 90 days.`;
    case 'MONTHLY':
      return `On the ${ordinal(settings.reminderMonthDay)} of each month, one message with the balance and a PDF statement of the last 90 days.`;
  }
}

/**
 * What WhatsApp is allowed to do without being asked.
 *
 * Two things: send each new invoice to its customer, and remind customers of what
 * they owe on a schedule. Both are off until somebody turns them on here, and the
 * card says exactly what turning each on means — because they change what customers
 * receive, not just what the shop sees.
 */
export function AutomaticSendingCard() {
  const queryClient = useQueryClient();

  const settings = useQuery({
    queryKey: whatsAppSettingsQueryKey,
    queryFn: ({ signal }) => fetchWhatsAppSettings(signal),
  });

  const save = useMutation({
    mutationFn: updateWhatsAppSettings,
    onSuccess: (next) => queryClient.setQueryData(whatsAppSettingsQueryKey, next),
  });

  return (
    <Card className="max-w-2xl">
      <CardHeader
        title="Automatic sending"
        description="Things WhatsApp does by itself, without anyone pressing a button. Everything here starts off."
      />
      {settings.isPending ? (
        <LoadingState label="Loading settings…" className="min-h-24" />
      ) : settings.isError ? (
        <ErrorState
          title="Could not load these settings"
          message={settings.error.message}
          onRetry={() => void settings.refetch()}
          className="min-h-24"
        />
      ) : (
        <CardBody className="grid grid-cols-1 gap-6">
          <section className="grid gap-4" aria-label="Invoices">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium">Send each new invoice to the customer</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  The invoice PDF goes to the customer’s number a couple of minutes after the sale, so a mistake can
                  still be cancelled first.
                </p>
              </div>
              <Switch
                label="Send each new invoice to the customer"
                checked={settings.data.autoSendInvoices}
                busy={save.isPending}
                onChange={(next) => save.mutate({ autoSendInvoices: next })}
              />
            </div>

            {settings.data.autoSendInvoices && settings.data.autoSendInvoicesSince && (
              <Callout tone="info" role="status">
                On since {formatDateTime(settings.data.autoSendInvoicesSince)}. Only invoices from then on are sent —
                older ones never are.
              </Callout>
            )}

            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Customers with no phone number are left alone.</li>
              <li>A number that is not on WhatsApp is skipped and shown in the log.</li>
              <li>An invoice not sent within 48 hours is dropped rather than arrive late.</li>
              <li>An invoice already sent by hand is not sent again.</li>
            </ul>
          </section>

          <hr className="border-border" />

          <RemindersSection settings={settings.data} busy={save.isPending} onChange={(changes) => save.mutate(changes)} />

          <p className="text-sm text-muted-foreground">
            Both follow the same sending hours and daily limit as every other message, and neither is sent to a customer
            marked “Don’t message”.
          </p>

          {save.isError && (
            <Callout tone="danger" role="alert">
              {save.error.message}
            </Callout>
          )}
        </CardBody>
      )}
    </Card>
  );
}

function RemindersSection({
  settings,
  busy,
  onChange,
}: {
  settings: WhatsAppSettings;
  busy: boolean;
  onChange: (changes: Parameters<typeof updateWhatsAppSettings>[0]) => void;
}) {
  const frequencyId = useId();
  const weekdayId = useId();
  const monthDayId = useId();

  return (
    <section className="grid gap-4" aria-label="Reminders">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium">Remind customers of what they owe</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            On the schedule below, every customer with a balance gets a reminder. Customers who owe nothing never do.
          </p>
        </div>
        <Switch
          label="Remind customers of what they owe"
          checked={settings.remindersEnabled}
          busy={busy}
          onChange={(next) => onChange({ remindersEnabled: next })}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor={frequencyId} className="text-sm font-medium">
            How often
          </label>
          <Select
            id={frequencyId}
            value={settings.reminderFrequency}
            disabled={busy}
            onChange={(event) => onChange({ reminderFrequency: event.target.value as ReminderFrequency })}
          >
            <option value="DAILY">Every day</option>
            <option value="WEEKLY">Every week</option>
            <option value="MONTHLY">Every month</option>
          </Select>
        </div>

        {settings.reminderFrequency === 'WEEKLY' && (
          <div className="grid gap-1.5">
            <label htmlFor={weekdayId} className="text-sm font-medium">
              On
            </label>
            <Select
              id={weekdayId}
              value={settings.reminderWeekday}
              disabled={busy}
              onChange={(event) => onChange({ reminderWeekday: Number(event.target.value) })}
            >
              {WEEKDAYS.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        )}

        {settings.reminderFrequency === 'MONTHLY' && (
          <div className="grid gap-1.5">
            <label htmlFor={monthDayId} className="text-sm font-medium">
              On day
            </label>
            <Select
              id={monthDayId}
              value={settings.reminderMonthDay}
              disabled={busy}
              onChange={(event) => onChange({ reminderMonthDay: Number(event.target.value) })}
            >
              {MONTH_DAYS.map((day) => (
                <option key={day} value={day}>
                  {ordinal(day)}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      <p className="text-sm text-muted-foreground">{describeSchedule(settings)}</p>

      {settings.remindersEnabled && settings.remindersSince && (
        <Callout tone="info" role="status">
          Active since {formatDateTime(settings.remindersSince)}. Days before then are never reminded for, and changing
          the schedule starts it afresh from the moment you change it.
        </Callout>
      )}

      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Each customer is reminded once per day, week or month — never twice for the same one.</li>
        <li>If the server was off on the day, reminders go out when it is back, within the same period.</li>
        <li>A customer who pays before their reminder is sent is skipped.</li>
        <li>Reminders wait behind invoices and messages typed by hand.</li>
      </ul>
    </section>
  );
}
