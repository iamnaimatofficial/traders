import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatMoney } from '@/lib/format';
import { validateAmount, validateTitle } from './line-validation';
import { LINE_KIND_LABELS, MAX_PAYSLIP_LINES, createPayslip, draftQueryKey, fetchDraft, isAddition, monthLabel, updatePayslip } from './payroll.api';
import type { LineKind, Payslip, PayslipDraft, PayslipLine } from './payroll.api';

/** A line as it is being typed: with a key for React, and amounts still as text. */
interface DraftLine {
  key: number;
  kind: LineKind;
  title: string;
  amount: string;
}

const KINDS: LineKind[] = ['BONUS', 'COMMISSION', 'ALLOWANCE', 'DEDUCTION'];

const PLACEHOLDERS: Record<LineKind, string> = {
  BONUS: 'e.g. Eid bonus',
  COMMISSION: 'e.g. Sales commission',
  ALLOWANCE: 'e.g. Travel allowance',
  DEDUCTION: 'e.g. Advance recovery',
};

/** Whole paisa from a validated amount string, without a float anywhere near it. */
function toPaisa(value: string): number {
  const [whole = '0', fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2));
}

/** Paisa as money, keeping the sign even when the whole-rupee part is zero (−0.50, not 0.50). */
function money(paisa: number, currency: string): string {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(paisa);
  return formatMoney(`${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`, currency);
}

export interface PayslipFormDialogProps {
  open: boolean;
  onClose: () => void;
  currency: string;
  /** Called with the saved payslip, so the screen can take the person to it. */
  onSaved?: (payslip: Payslip) => void;
}

/**
 * Make a payslip — or, for one not yet paid, change it.
 *
 * It opens with the employee's base salary and their standing deductions already on
 * it, and the person adds what is particular to this month: a bonus, commission, an
 * allowance, a one-off deduction. For anyone paid commission it offers the figure
 * worked out from the month's sales as a suggestion, never silently applied.
 *
 * The running total beside the lines is a convenience while typing; the server totals
 * the payslip again, and that is the figure stored and printed.
 */
export function PayslipFormDialog(
  props: PayslipFormDialogProps &
    ({ employee: { userId: string; name: string }; month: string; payslip?: undefined } | { payslip: Payslip; employee?: undefined; month?: undefined }),
) {
  const { open, onClose, payslip } = props;

  // Creating starts from what the server offers; editing starts from the payslip itself.
  const userId = payslip ? payslip.userId : props.employee.userId;
  const month = payslip ? payslip.periodMonth : props.month;
  const draft = useQuery({
    queryKey: draftQueryKey(userId, month),
    queryFn: ({ signal }) => fetchDraft(userId, month, signal),
    enabled: open && !payslip,
    staleTime: 0,
    gcTime: 0,
  });

  const title = payslip ? `Edit ${payslip.number}` : `New payslip — ${props.employee?.name ?? ''}`;

  return (
    <Dialog open={open} onClose={onClose} size="lg" title={title} description={`${monthLabel(month)}`}>
      {!payslip && draft.isPending && <LoadingState label="Preparing the payslip…" className="min-h-48" />}
      {!payslip && draft.isError && <ErrorState message={draft.error.message} onRetry={() => void draft.refetch()} className="min-h-48" />}
      {!payslip && draft.data?.existing && (
        <div className="grid gap-4 p-5">
          <Callout tone="warning" size="md" role="status">
            {draft.data.name} already has a payslip for {monthLabel(month)} ({draft.data.existing.number}). Open it from the payroll list to change it, or
            cancel it first to make a new one.
          </Callout>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
      {!payslip && draft.data && !draft.data.existing && <Editor {...props} draft={draft.data} onClose={onClose} />}
      {payslip && <Editor {...props} payslip={payslip} onClose={onClose} />}
    </Dialog>
  );
}

function Editor({
  onClose,
  onSaved,
  currency,
  draft,
  payslip,
}: PayslipFormDialogProps & { draft?: PayslipDraft; payslip?: Payslip }) {
  const queryClient = useQueryClient();
  const [nextKey, setNextKey] = useState(1000);
  const [lines, setLines] = useState<DraftLine[]>(() =>
    (payslip ? payslip.lines : (draft?.standingLines ?? [])).map((line, index) => ({
      key: index,
      kind: line.kind,
      title: line.title,
      amount: line.amount,
    })),
  );
  const [notes, setNotes] = useState(payslip?.notes ?? '');
  const [errors, setErrors] = useState<Record<number, { title?: string; amount?: string }>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const base = payslip?.baseSalary ?? draft?.baseSalary ?? '0';
  const suggestion = draft?.suggestedCommission ?? null;

  const totals = lines.reduce(
    (sum, line) => {
      const valid = validateAmount(line.amount) === null;
      const paisa = valid ? toPaisa(line.amount) : 0;
      return isAddition(line.kind) ? { ...sum, additions: sum.additions + paisa } : { ...sum, deductions: sum.deductions + paisa };
    },
    { additions: 0, deductions: 0 },
  );
  const net = toPaisa(base) + totals.additions - totals.deductions;

  const add = (kind: LineKind, preset?: { title: string; amount: string }) => {
    if (lines.length >= MAX_PAYSLIP_LINES) return;
    setLines((current) => [...current, { key: nextKey, kind, title: preset?.title ?? '', amount: preset?.amount ?? '' }]);
    setNextKey((key) => key + 1);
  };
  const change = (key: number, changes: Partial<DraftLine>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...changes } : line)));
  const remove = (key: number) => setLines((current) => current.filter((line) => line.key !== key));

  const save = useMutation({
    mutationFn: () => {
      const payload: PayslipLine[] = lines.map((line) => ({ kind: line.kind, title: line.title.trim(), amount: line.amount.trim() }));
      return payslip
        ? updatePayslip(payslip.id, { lines: payload, notes: notes.trim() })
        : createPayslip({ userId: draft?.userId ?? '', month: draft?.month ?? '', lines: payload, ...(notes.trim() ? { notes: notes.trim() } : {}) });
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
      onSaved?.(saved);
      onClose();
    },
    onError: (error) => setFormError(error.message),
  });

  const submit = () => {
    const found: Record<number, { title?: string; amount?: string }> = {};
    for (const line of lines) {
      const title = validateTitle(line.title);
      const amount = validateAmount(line.amount);
      if (title || amount) found[line.key] = { ...(title ? { title } : {}), ...(amount ? { amount } : {}) };
    }
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    if (net <= 0) {
      setFormError(net === 0 ? 'There is nothing to pay: the net salary is zero.' : 'The deductions are more than the pay, so the net salary would be below zero.');
      return;
    }
    save.mutate();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-1 gap-5 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-surface-sunken px-4 py-3">
          <span className="text-sm text-muted-foreground">
            {draft?.name ?? payslip?.employeeName} · {draft?.roleName ?? payslip?.employeeRole}
          </span>
          <span className="text-sm">
            Base salary <span className="font-semibold tabular-nums">{formatMoney(base, currency)}</span>
          </span>
        </div>

        {suggestion && !lines.some((line) => line.kind === 'COMMISSION') && (
          <Callout tone="info" size="md" role="status" icon={Sparkles}>
            {Number(suggestion.amount) > 0 ? (
              <>
                Suggested commission: <strong>{formatMoney(suggestion.amount, currency)}</strong> — {suggestion.rate}% of {formatMoney(suggestion.salesTotal, currency)}{' '}
                in sales across {suggestion.invoiceCount} invoice{suggestion.invoiceCount === 1 ? '' : 's'} booked this month.{' '}
                <button
                  type="button"
                  className="font-semibold underline underline-offset-2"
                  onClick={() => add('COMMISSION', { title: 'Sales commission', amount: suggestion.amount })}
                >
                  Add it
                </button>
              </>
            ) : (
              <>No sales were booked by this employee this month, so there is no commission to suggest.</>
            )}
          </Callout>
        )}

        <section aria-label="Adjustments" className="grid gap-3">
          <div>
            <h3 className="text-sm font-semibold">Adjustments</h3>
            <p className="text-sm text-muted-foreground">
              Bonuses, commission and allowances are added to the pay. Deductions are taken off it. All of them appear on the payslip under their title.
            </p>
          </div>

          {lines.length === 0 && <p className="rounded-md border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">None yet. Add one below, or create the payslip as it is.</p>}

          {lines.map((line, index) => {
            const number = index + 1;
            const problem = errors[line.key];
            return (
              <div key={line.key} className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_1fr_9rem_auto] sm:items-start" role="group" aria-label={`Adjustment ${number}`}>
                <Select
                  aria-label={`Line ${number} type`}
                  className="h-10 text-sm"
                  value={line.kind}
                  onChange={(event) => change(line.key, { kind: event.target.value as LineKind })}
                >
                  {KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {LINE_KIND_LABELS[kind]}
                    </option>
                  ))}
                </Select>
                <div>
                  <Input
                    aria-label={`Line ${number} title`}
                    placeholder={PLACEHOLDERS[line.kind]}
                    className="h-10 text-sm"
                    value={line.title}
                    onChange={(event) => change(line.key, { title: event.target.value })}
                  />
                  {problem?.title && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{problem.title}</p>}
                </div>
                <div>
                  <Input
                    aria-label={`Line ${number} amount`}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="h-10 text-right text-sm"
                    value={line.amount}
                    onChange={(event) => change(line.key, { amount: event.target.value })}
                  />
                  {problem?.amount && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{problem.amount}</p>}
                </div>
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove line ${number}`} onClick={() => remove(line.key)}>
                  <Trash2 aria-hidden className="h-4 w-4" />
                </Button>
              </div>
            );
          })}

          <div className="flex flex-wrap gap-2">
            {KINDS.map((kind) => (
              <Button key={kind} type="button" size="sm" variant="secondary" disabled={lines.length >= MAX_PAYSLIP_LINES} onClick={() => add(kind)}>
                <Plus aria-hidden className="h-3.5 w-3.5" />
                {LINE_KIND_LABELS[kind]}
              </Button>
            ))}
          </div>
          {lines.length >= MAX_PAYSLIP_LINES && (
            <p className="text-xs text-muted-foreground">A payslip holds at most {MAX_PAYSLIP_LINES} lines, so it always fits on one page.</p>
          )}
        </section>

        <Field label="Notes" description="Printed on the payslip. Optional.">
          {(controlProps) => <Textarea {...controlProps} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />}
        </Field>

        <dl className="grid gap-1.5 rounded-md border border-border px-4 py-3 text-sm" aria-label="Payslip totals">
          <Total label="Base salary" value={money(toPaisa(base), currency)} />
          <Total label="Bonus, commission and allowances" value={`+ ${money(totals.additions, currency)}`} />
          <Total label="Deductions" value={`− ${money(totals.deductions, currency)}`} />
          <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2 text-base font-semibold">
            <dt>Net salary</dt>
            <dd className={net <= 0 ? 'tabular-nums text-destructive' : 'tabular-nums'} data-testid="net-salary">
              {money(net, currency)}
            </dd>
          </div>
        </dl>

        {formError && <FormAlert>{formError}</FormAlert>}
      </div>

      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          <FilePlus2 aria-hidden className="h-4 w-4" />
          {save.isPending ? 'Saving…' : payslip ? 'Save changes' : 'Create payslip'}
        </Button>
      </div>
    </form>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
