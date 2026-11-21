import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { formatDateTime } from '@/lib/format';
import { MessagePreview } from './message-preview';
import { useSaveWhatsAppSettings, useWhatsAppSettings } from './use-whatsapp-settings';
import { MESSAGE_LANGUAGE_LABELS } from './whatsapp.api';
import type { MessageLanguage, WhatsAppSettings, WhatsAppSettingsChanges } from './whatsapp.api';

/**
 * What WhatsApp is allowed to do without being asked.
 *
 * Three automatic things: send each new invoice to its customer, remind late customers
 * on the recovery ladder, and thank a customer who pays. All are off until somebody turns
 * them on here, and the card says exactly what turning each on means — because they
 * change what customers receive, not just what the shop sees. How the messages read is
 * the card beside it, MessageWordingCard.
 */
export function AutomaticSendingCard() {
  const settings = useWhatsAppSettings();
  const save = useSaveWhatsAppSettings();

  return (
    <Card>
      <CardHeader
        title="Automatic sending"
        description="Things WhatsApp does by itself, without anyone pressing a button. Every switch here starts off."
      />
      <SettingsBody settings={settings}>
        {(data) => (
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
                  checked={data.autoSendInvoices}
                  busy={save.isPending}
                  onChange={(next) => save.mutate({ autoSendInvoices: next })}
                />
              </div>

              {data.autoSendInvoices && data.autoSendInvoicesSince && (
                <Callout tone="info" role="status">
                  On since {formatDateTime(data.autoSendInvoicesSince)}. Only invoices from then on are sent — older
                  ones never are.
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

            <RemindersSection settings={data} busy={save.isPending} onChange={(changes) => save.mutate(changes)} />

            <hr className="border-border" />

            <ThankYouSection settings={data} busy={save.isPending} onChange={(changes) => save.mutate(changes)} />

            <p className="text-sm text-muted-foreground">
              All of these follow the same sending hours and daily limit as every other message. Invoices, reminders and
              thank-yous are never sent to a customer marked “Don’t message”.
            </p>

            <SaveError error={save.error} />
          </CardBody>
        )}
      </SettingsBody>
    </Card>
  );
}

/**
 * How the messages read: the language they are written in, who signs them, whether
 * thank-yous and reminders go as pictures, and a preview of each.
 */
export function MessageWordingCard() {
  const settings = useWhatsAppSettings();
  const save = useSaveWhatsAppSettings();

  return (
    <Card>
      <CardHeader
        title="How the messages read"
        description="Every message is written in the language below and signed with the name below."
      />
      <SettingsBody settings={settings}>
        {(data) => (
          <CardBody className="grid grid-cols-1 gap-5">
            <WordingSection settings={data} busy={save.isPending} onChange={(changes) => save.mutate(changes)} />
            <SaveError error={save.error} />
          </CardBody>
        )}
      </SettingsBody>
    </Card>
  );
}

/** A card's body once the settings are in; until then, or if they cannot be read, it says so. */
function SettingsBody({
  settings,
  children,
}: {
  settings: UseQueryResult<WhatsAppSettings>;
  children: (data: WhatsAppSettings) => ReactNode;
}) {
  if (settings.isPending) return <LoadingState label="Loading settings…" className="min-h-24" />;
  if (settings.isError) {
    return (
      <ErrorState
        title="Could not load these settings"
        message={settings.error.message}
        onRetry={() => void settings.refetch()}
        className="min-h-24"
      />
    );
  }
  return children(settings.data);
}

function SaveError({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <Callout tone="danger" role="alert">
      {error.message}
    </Callout>
  );
}

type OnChange = (changes: WhatsAppSettingsChanges) => void;

function RemindersSection({
  settings,
  busy,
  onChange,
}: {
  settings: WhatsAppSettings;
  busy: boolean;
  onChange: OnChange;
}) {
  return (
    <section className="grid gap-4" aria-label="Reminders">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium">Remind customers of what they owe</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Late customers get a reminder on each day of the ladder set in Settings → Recovery, at most one a day.
          </p>
        </div>
        <Switch
          label="Remind customers of what they owe"
          checked={settings.remindersEnabled}
          busy={busy}
          onChange={(next) => onChange({ remindersEnabled: next })}
        />
      </div>

      {settings.remindersEnabled && settings.remindersSince && (
        <Callout tone="info" role="status">
          Active since {formatDateTime(settings.remindersSince)}. Ladder days before then are never sent.
        </Callout>
      )}

      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>A customer who pays, is paused, or is marked “Don’t message” before a reminder is sent is skipped.</li>
        <li>A reminder not sent within 3 days of its day is dropped rather than arrive late.</li>
        <li>Reminders wait behind invoices and messages typed by hand.</li>
      </ul>
    </section>
  );
}

function ThankYouSection({
  settings,
  busy,
  onChange,
}: {
  settings: WhatsAppSettings;
  busy: boolean;
  onChange: OnChange;
}) {
  return (
    <section className="grid gap-4" aria-label="Thank-you">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium">Thank customers when they pay</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            A customer whose payment is recorded on its own gets a thank-you receipt: what they paid and what they still
            owe, or that their account is clear.
          </p>
        </div>
        <Switch
          label="Thank customers when they pay"
          checked={settings.autoSendThankYou}
          busy={busy}
          onChange={(next) => onChange({ autoSendThankYou: next })}
        />
      </div>

      {settings.autoSendThankYou && settings.autoSendThankYouSince && (
        <Callout tone="info" role="status">
          The thank-you is on since {formatDateTime(settings.autoSendThankYouSince)}. Only payments recorded from then
          on are thanked.
        </Callout>
      )}

      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Money taken with a sale is not thanked here: the invoice message already shows it.</li>
        <li>Customers with no phone number, or marked “Don’t message”, are left alone.</li>
        <li>The thank-you goes a couple of minutes after the payment, so a mistake can be put right first.</li>
        <li>A thank-you not sent within 48 hours of the payment is dropped rather than arrive late.</li>
      </ul>
    </section>
  );
}

/**
 * The name that signs the messages. Saved when the box is left, not on every key: each
 * save is a request, and half a name is never what anyone meant to send.
 */
function SenderName({ saved, onSave }: { saved: string; onSave: (name: string | null) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(saved);

  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Sender name
      </label>
      <Input
        id={id}
        value={draft}
        maxLength={40}
        placeholder="Imran"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const name = draft.trim();
          setDraft(name);
          if (name !== saved) onSave(name === '' ? null : name);
        }}
      />
      <p className="text-xs text-muted-foreground">
        Signs each message. Leave it empty to sign with the shop’s name alone.
      </p>
    </div>
  );
}

function WordingSection({ settings, busy, onChange }: { settings: WhatsAppSettings; busy: boolean; onChange: OnChange }) {
  const languageId = useId();

  return (
    <section className="grid gap-5" aria-label="Message wording">
      {/* Top-aligned: the sender's help line must not push the language box down to meet it. */}
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor={languageId} className="text-sm font-medium">
            Message language
          </label>
          <Select
            id={languageId}
            value={settings.messageLanguage}
            onChange={(event) => onChange({ messageLanguage: event.target.value as MessageLanguage })}
          >
            {(Object.keys(MESSAGE_LANGUAGE_LABELS) as MessageLanguage[]).map((language) => (
              <option key={language} value={language}>
                {MESSAGE_LANGUAGE_LABELS[language]}
              </option>
            ))}
          </Select>
        </div>

        {/* Keyed by the saved name, so the box shows what the server kept (trimmed, or none). */}
        <SenderName
          key={settings.senderName ?? ''}
          saved={settings.senderName ?? ''}
          onSave={(name) => onChange({ senderName: name })}
        />
      </div>

      <div className="flex items-start justify-between gap-4 border-t border-border pt-5">
        <div className="min-w-0">
          <p className="font-medium">Send as pictures</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Thank-yous and reminders go as a picture with your logo, the amounts and the customer’s name, and the message
            as its caption. Off, the message goes on its own.
          </p>
        </div>
        <Switch
          label="Send thank-yous and reminders as pictures"
          checked={settings.sendPictures}
          busy={busy}
          onChange={(next) => onChange({ sendPictures: next })}
        />
      </div>

      <MessagePreview savedLanguage={settings.messageLanguage} sendPictures={settings.sendPictures} />
    </section>
  );
}
