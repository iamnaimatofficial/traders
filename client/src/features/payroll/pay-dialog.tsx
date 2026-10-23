import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { monthLabel, payPayslip } from './payroll.api';
import type { PayslipSummary } from './payroll.api';

const SUGGESTED_METHODS = ['Cash', 'Bank', 'Other'] as const;

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Noon on the chosen day, never later than now, so "today" is not read as a future time. */
function paidAtIso(date: string): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const noon = new Date(year, month - 1, day, 12, 0, 0, 0);
  const now = new Date();
  return (noon > now ? now : noon).toISOString();
}

/**
 * Record that a payslip has been paid.
 *
 * Says what will happen before it does: paying writes a "Salaries" expense for the
 * net amount, so the cash book and the profit figures see the money leave.
 */
export function PayDialog({
  open,
  onClose,
  payslip,
  currency,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  payslip: Pick<PayslipSummary, 'id' | 'number' | 'employeeName' | 'periodMonth' | 'netSalary'>;
  currency: string;
  onPaid?: () => void;
}) {
  const queryClient = useQueryClient();
  const methodListId = useId();
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });

  const [method, setMethod] = useState<string | null>(null);
  const [paidOn, setPaidOn] = useState(todayLocal);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Starts on the shop's usual way of paying, until the person chooses another.
  const methodValue = method ?? business.data?.defaultPaymentMethod ?? '';

  const pay = useMutation({
    mutationFn: () =>
      payPayslip(payslip.id, {
        paymentMethod: methodValue.trim(),
        paidAt: paidAtIso(paidOn),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
      await queryClient.invalidateQueries({ queryKey: ['expenses'] });
      onPaid?.();
      onClose();
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={`Pay ${payslip.employeeName}`}
      description={`${payslip.number} · ${monthLabel(payslip.periodMonth)}`}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (methodValue.trim().length < 2) {
            setError('Say how it was paid — Cash, Bank or something else.');
            return;
          }
          setError(null);
          pay.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-4 p-5">
          <p className="flex items-baseline justify-between gap-3 rounded-md bg-surface-sunken px-4 py-3">
            <span className="text-sm text-muted-foreground">Net salary</span>
            <span className="text-lg font-semibold tabular-nums">{formatMoney(payslip.netSalary, currency)}</span>
          </p>

          <Field label="Paid by" required error={error ?? undefined}>
            {(controlProps) => (
              <>
                <Input {...controlProps} list={methodListId} value={methodValue} onChange={(event) => setMethod(event.target.value)} />
                <datalist id={methodListId}>
                  {SUGGESTED_METHODS.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </>
            )}
          </Field>

          <Field label="Paid on" required>
            {(controlProps) => (
              <Input {...controlProps} type="date" max={todayLocal()} value={paidOn} onChange={(event) => event.target.value && setPaidOn(event.target.value)} />
            )}
          </Field>

          <Field label="Reference" description="Receipt or cheque number. Optional.">
            {(controlProps) => <Input {...controlProps} value={reference} onChange={(event) => setReference(event.target.value)} />}
          </Field>

          <Callout tone="info" role="status">
            This records a Salaries expense of {formatMoney(payslip.netSalary, currency)}, so the cash book shows the money leaving. You can mark
            the payslip unpaid again to undo it.
          </Callout>

          {pay.isError && <FormAlert>{pay.error.message}</FormAlert>}
        </div>
        <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pay.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={pay.isPending}>
            <HandCoins aria-hidden className="h-4 w-4" />
            {pay.isPending ? 'Recording…' : 'Mark as paid'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
