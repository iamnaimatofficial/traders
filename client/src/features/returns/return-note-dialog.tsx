import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { PdfPreviewDialog } from '@/components/ui/pdf-preview-dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { WhatsAppShareButton } from '@/components/ui/whatsapp-share-button';
import { formatMoney } from '@/lib/format';
import { toast } from '@/lib/toast';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { cancelReturn, fetchReturn, fetchReturnPaper, returnKey, returnPaperKey, useReturnsChanged } from './returns.api';
import type { SalesReturn } from './returns.api';

/** What to hand over, said the moment a return is saved. */
function savedText(note: SalesReturn, currency: string): string {
  const off = Number(note.offBalance) > 0 ? ` ${formatMoney(note.offBalance, currency)} came off the balance.` : '';
  const cash = Number(note.cashPaid) > 0 ? ` Give the customer ${formatMoney(note.cashPaid, currency)} cash.` : '';
  return `Return saved.${off}${cash}`;
}

/**
 * The return note: the paper as it prints, with sharing and undoing beside it. Opens on its
 * own after a save, and from the list or the bill after that.
 */
export function ReturnNoteDialog({ id, saved = false, onClose }: { id: string; saved?: boolean; onClose: () => void }) {
  const { can } = useSession();
  const [paper, setPaper] = useState<'slip' | 'a4' | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const note = useQuery({ queryKey: returnKey(id), queryFn: ({ signal }) => fetchReturn(id, signal) });
  const business = useQuery({ queryKey: businessQueryKey, queryFn: ({ signal }) => fetchBusiness(signal), staleTime: 5 * 60_000 });
  const currency = business.data?.currency ?? 'PKR';
  // The everyday paper first, as on a bill. The other is one press away.
  const shown = paper ?? ((business.data?.slipPaper ?? 'OFF') === 'OFF' ? 'a4' : 'slip');

  const data = note.data;
  const name = data?.returnNumber ?? 'Return note';
  const bills = [...new Set(data?.items.flatMap((item) => item.invoiceNumber ?? []) ?? [])];
  const cancelled = data?.status === 'CANCELLED';

  return (
    <>
      <PdfPreviewDialog
        open={!cancelling && !business.isPending}
        onClose={onClose}
        title={`Return note ${data ? name : ''}`.trim()}
        description={data ? `${data.customerName}, ${bills.length > 0 ? `from ${bills.join(', ')}` : 'no bill'}` : undefined}
        noun="return note"
        queryKey={returnPaperKey(id, shown)}
        load={(signal) => fetchReturnPaper(id, shown, signal)}
        fallbackFilename={`return-${name}.pdf`}
        headerActions={
          <SegmentedControl
            label="Paper"
            value={shown}
            options={[
              { value: 'slip', label: 'Slip' },
              { value: 'a4', label: 'A4' },
            ]}
            onChange={setPaper}
          />
        }
        banner={
          <>
            {saved && data && (
              <Callout tone="success" size="md" role="status">
                {savedText(data, currency)}
              </Callout>
            )}
            {cancelled && (
              <Callout tone="warning" size="md">
                This return was cancelled. Stock, balance and cash were put back.
                {data.cancelReason && ` Reason: ${data.cancelReason}`}
              </Callout>
            )}
          </>
        }
        actions={
          data && (
            <>
              {!cancelled && can(PERMISSIONS.RETURNS_CANCEL) && (
                <Button variant="ghost" size="sm" className="text-danger" onClick={() => setCancelling(true)}>
                  Cancel return
                </Button>
              )}
              <WhatsAppShareButton
                path={`/sales-returns/${id}/pdf`}
                filename={`return-${name}.pdf`}
                title={`Return note ${name}`}
                text={`Return note ${name} for ${data.customerName}`}
              />
            </>
          )
        }
      />
      {cancelling && data && <CancelReturnDialog note={data} onKeep={() => setCancelling(false)} onCancelled={onClose} />}
    </>
  );
}

function CancelReturnDialog({ note, onKeep, onCancelled }: { note: SalesReturn; onKeep: () => void; onCancelled: () => void }) {
  const queryClient = useQueryClient();
  const changed = useReturnsChanged();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);

  // After the dialog has opened and put the cursor on its close button.
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);

  const mutation = useMutation({
    mutationFn: () => cancelReturn(note.id, reason.trim()),
    onSuccess: (updated) => {
      queryClient.setQueryData(returnKey(note.id), updated);
      changed();
      toast({ tone: 'success', title: `${note.returnNumber} was cancelled.` });
      onCancelled();
    },
  });

  return (
    <Dialog open onClose={onKeep} size="sm" title={`Cancel ${note.returnNumber}?`} description="Use this if the return was entered by mistake.">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (reason.trim() === '') setMissing(true);
          else mutation.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-4 p-5">
          <p className="text-body-sm text-ink-muted">
            Stock, the customer’s balance and cash go back to how they were. The note stays in the list, marked Cancelled.
          </p>
          <Field label="Reason" required error={missing && reason.trim() === '' ? 'Write why you are cancelling it.' : undefined}>
            {(controlProps) => <Input {...controlProps} ref={field} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}
          </Field>
          {mutation.isError && <FormAlert>{mutation.error.message}</FormAlert>}
        </div>
        <div className="flex justify-end gap-3 border-t border-line bg-surface px-5 py-4">
          <Button variant="secondary" onClick={onKeep} disabled={mutation.isPending}>
            Keep return
          </Button>
          <Button type="submit" variant="destructive" loading={mutation.isPending}>
            Cancel return
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
