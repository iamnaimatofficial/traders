import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { FormAlert } from '@/components/ui/field';
import { LoadingState } from '@/components/ui/states';
import { sendBulkReminders } from './whatsapp.api';
import type { BulkReminderFilter, BulkReminderResult } from './whatsapp.api';

export interface BulkReminderDialogProps {
  open: boolean;
  onClose: () => void;
  /** The Customer credits filters at the moment of pressing. They decide who is reminded. */
  filter: BulkReminderFilter;
  /** The same filters in words, so the person can see what "everyone on this list" means. */
  scope: string[];
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Remind everyone on the Customer credits list, with a look first.
 *
 * One press here can reach hundreds of customers, so nothing is queued until the
 * person has seen the numbers: how many will be reminded, how many already have one
 * waiting, and who is being left out and why. Only then is there a button, and it
 * names the count.
 */
export function BulkReminderDialog(props: BulkReminderDialogProps) {
  // Mounted only while open, so every opening starts from a fresh preview.
  return props.open ? <BulkReminderDialogBody {...props} /> : null;
}

function BulkReminderDialogBody({ onClose, filter, scope }: BulkReminderDialogProps) {
  const queryClient = useQueryClient();
  const groupId = useId();
  const [withStatement, setWithStatement] = useState(false);
  const [result, setResult] = useState<BulkReminderResult | null>(null);

  // A look, not a send: `dryRun` asks the server who would be reminded and queues nothing.
  const preview = useQuery({
    queryKey: ['whatsapp', 'bulk-preview', filter, withStatement],
    queryFn: () => sendBulkReminders({ filter, withStatement, dryRun: true }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const send = useMutation({
    mutationFn: () => sendBulkReminders({ filter, withStatement, dryRun: false }),
    onSuccess: async (done) => {
      setResult(done);
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'messages'] });
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'summary'] });
    },
  });

  const description = ['Customers who owe money', ...scope].join(' · ');

  return (
    <Dialog open onClose={onClose} size="sm" title="Send balance reminders" description={description}>
      {result ? (
        <>
          <div className="grid grid-cols-1 gap-4 p-5">
            <Callout tone="success" size="md" role="status">
              {result.queued === 0
                ? 'Nothing new was queued.'
                : `Queued ${plural(result.queued, 'reminder', 'reminders')}.`}
              {result.alreadyWaiting > 0 && ` ${result.alreadyWaiting} already had one waiting.`}
              {result.skipped.length > 0 && ` ${result.skipped.length} skipped.`}
            </Callout>
            <p className="text-sm text-muted-foreground">
              They go out one at a time, within the sending hours and the daily limit, biggest balance first, after any
              message typed by hand and any new invoice. Follow them in the delivery log under Settings → WhatsApp.
            </p>
          </div>
          <div className="flex justify-end border-t border-border bg-card px-5 py-4">
            <Button onClick={onClose}>Done</Button>
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 p-5">
            <fieldset className="grid gap-2" aria-labelledby={groupId}>
              <legend id={groupId} className="text-sm font-medium">
                What to send
              </legend>
              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="radio"
                  name="bulk-reminder-kind"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={!withStatement}
                  onChange={() => setWithStatement(false)}
                />
                <span>
                  <span className="font-medium">A short reminder</span>
                  <span className="block text-muted-foreground">The balance owed today, as the reminder picture with a short message.</span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="radio"
                  name="bulk-reminder-kind"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={withStatement}
                  onChange={() => setWithStatement(true)}
                />
                <span>
                  <span className="font-medium">With a statement</span>
                  <span className="block text-muted-foreground">One message: the balance, and a PDF statement of the last 90 days.</span>
                </span>
              </label>
            </fieldset>

            {preview.isPending && <LoadingState label="Checking who will be reminded…" className="min-h-24 p-4" />}

            {preview.isError && <FormAlert>{preview.error.message}</FormAlert>}

            {preview.data && <Preview data={preview.data} />}

            {send.isError && <FormAlert>{send.error.message}</FormAlert>}
          </div>

          <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
            <Button variant="secondary" onClick={onClose} disabled={send.isPending}>
              Cancel
            </Button>
            <Button
              loading={send.isPending}
              disabled={!preview.data || preview.data.queued === 0 || preview.isFetching}
              onClick={() => send.mutate()}
            >
              <BellRing aria-hidden className="h-4 w-4" />
              {send.isPending
                ? 'Queuing…'
                : preview.data && preview.data.queued > 0
                  ? `Send ${plural(preview.data.queued, 'reminder', 'reminders')}`
                  : 'Send reminders'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

function Preview({ data }: { data: BulkReminderResult }) {
  if (data.matched === 0) {
    return (
      <Callout tone="info" role="status">
        Nobody on this list owes anything, so there is nobody to remind.
      </Callout>
    );
  }

  return (
    <div className="grid gap-3" role="status">
      <p className="text-sm">
        <span className="font-semibold tabular-nums">{plural(data.queued, 'customer', 'customers')}</span> will be
        reminded.
      </p>
      {data.alreadyWaiting > 0 && (
        <p className="text-sm text-muted-foreground">
          {plural(data.alreadyWaiting, 'customer already has', 'customers already have')} a reminder waiting, and will not
          get another.
        </p>
      )}
      {data.skipped.length > 0 && (
        <details className="rounded-md border border-border text-sm">
          <summary className="cursor-pointer px-3 py-2 font-medium">
            {plural(data.skipped.length, 'customer', 'customers')} will be skipped
          </summary>
          <ul className="max-h-48 divide-y divide-border overflow-y-auto border-t border-border">
            {data.skipped.map((item) => (
              <li key={item.customerId} className="px-3 py-2">
                <span className="font-medium">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{item.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {data.truncated && (
        <Callout tone="warning" role="status">
          This list is longer than one go allows, so only the {data.matched} biggest balances are included. To reach the
          rest, narrow the list — by route, or by searching — and send in parts.
        </Callout>
      )}
    </div>
  );
}
