import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { FormAlert, Input } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { formatMoney } from '@/lib/format';
import { createDeduction, deleteDeduction, fetchDeductions, updateDeduction } from './payroll.api';
import type { Deduction, EmployeePayrollRow } from './payroll.api';
import { validateAmount, validateTitle } from './line-validation';

const deductionsKey = (userId: string) => ['payroll', 'deductions', userId] as const;

/**
 * An employee's standing deductions: what is taken from their pay every month until
 * it is switched off — an advance being recovered, a loan instalment, a uniform.
 *
 * These are templates. A payslip copies the ones that are on when it is created, so
 * changing or removing one here never alters a payslip that already exists.
 */
export function DeductionsDialog({
  open,
  onClose,
  employee,
  canManage,
  currency,
}: {
  open: boolean;
  onClose: () => void;
  employee: EmployeePayrollRow;
  canManage: boolean;
  currency: string;
}) {
  const queryClient = useQueryClient();
  const deductions = useQuery({
    queryKey: deductionsKey(employee.userId),
    queryFn: ({ signal }) => fetchDeductions(employee.userId, signal),
  });

  // The monthly view shows these totals too, so it is refreshed with every change.
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: deductionsKey(employee.userId) });
    await queryClient.invalidateQueries({ queryKey: ['payroll', 'overview'] });
  };

  const total = (deductions.data ?? []).filter((item) => item.active).reduce((sum, item) => sum + Number(item.amount), 0);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={`Deductions — ${employee.name}`}
      description="Taken from every payslip until switched off. A payslip copies these when it is created, so changing one never alters a payslip already made."
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Taken each month: <span className="font-semibold text-foreground tabular-nums">{formatMoney(String(total), currency)}</span>
          </p>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 p-5">
        {deductions.isPending && <LoadingState label="Loading deductions…" className="min-h-24 p-4" />}
        {deductions.isError && <ErrorState message={deductions.error.message} onRetry={() => void deductions.refetch()} className="min-h-24" />}

        {deductions.data && deductions.data.length === 0 && (
          <Callout tone="info" role="status">
            No standing deductions. {canManage ? 'Add one below — an advance being recovered, for example.' : ''}
          </Callout>
        )}

        {deductions.data && deductions.data.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border" aria-label="Standing deductions">
            {deductions.data.map((item) => (
              <DeductionRow key={item.id} item={item} canManage={canManage} currency={currency} onChanged={refresh} />
            ))}
          </ul>
        )}

        {canManage && <AddDeduction userId={employee.userId} onAdded={refresh} />}
      </div>
    </Dialog>
  );
}

function DeductionRow({
  item,
  canManage,
  currency,
  onChanged,
}: {
  item: Deduction;
  canManage: boolean;
  currency: string;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [amount, setAmount] = useState(item.amount);
  const [errors, setErrors] = useState<{ title?: string; amount?: string }>({});

  const save = useMutation({
    mutationFn: (changes: { title?: string; amount?: string; active?: boolean }) => updateDeduction(item.id, changes),
    onSuccess: async () => {
      setEditing(false);
      await onChanged();
    },
  });
  const remove = useMutation({ mutationFn: () => deleteDeduction(item.id), onSuccess: onChanged });

  const commit = () => {
    const next = { title: validateTitle(title), amount: validateAmount(amount) };
    setErrors({ ...(next.title ? { title: next.title } : {}), ...(next.amount ? { amount: next.amount } : {}) });
    if (next.title || next.amount) return;
    save.mutate({ title: title.trim(), amount: amount.trim() });
  };

  if (editing) {
    return (
      <li className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-[1fr_8rem_auto] sm:items-start">
        <div>
          <Input aria-label={`Title for ${item.title}`} value={title} onChange={(event) => setTitle(event.target.value)} className="h-9 text-sm" />
          {errors.title && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errors.title}</p>}
        </div>
        <div>
          <Input
            aria-label={`Amount for ${item.title}`}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="h-9 text-right text-sm"
          />
          {errors.amount && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errors.amount}</p>}
        </div>
        <div className="flex gap-1">
          <Button size="sm" loading={save.isPending} onClick={commit} aria-label={`Save ${item.title}`}>
            <Check aria-hidden className="h-3.5 w-3.5" />
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} aria-label="Cancel editing">
            <X aria-hidden className="h-3.5 w-3.5" />
          </Button>
        </div>
        {save.isError && <div className="sm:col-span-3"><FormAlert>{save.error.message}</FormAlert></div>}
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <div className="min-w-0 flex-1">
        <p className={item.active ? 'font-medium' : 'font-medium text-muted-foreground line-through'}>{item.title}</p>
        <p className="text-xs text-muted-foreground">{item.active ? 'Taken every month' : 'Switched off'}</p>
      </div>
      <p className="tabular-nums font-semibold">{formatMoney(item.amount, currency)}</p>
      {canManage && (
        <div className="flex items-center gap-1">
          <Switch
            label={`${item.title} is on`}
            checked={item.active}
            busy={save.isPending}
            onChange={(next) => save.mutate({ active: next })}
          />
          <Button size="sm" variant="ghost" aria-label={`Edit ${item.title}`} onClick={() => setEditing(true)}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Remove ${item.title}`} loading={remove.isPending} onClick={() => remove.mutate()}>
            <Trash2 aria-hidden className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      {(save.isError || remove.isError) && (
        <div className="w-full">
          <FormAlert>{(save.error ?? remove.error)?.message}</FormAlert>
        </div>
      )}
    </li>
  );
}

function AddDeduction({ userId, onAdded }: { userId: string; onAdded: () => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<{ title?: string; amount?: string }>({});

  const add = useMutation({
    mutationFn: () => createDeduction(userId, { title: title.trim(), amount: amount.trim() }),
    onSuccess: async () => {
      setTitle('');
      setAmount('');
      setErrors({});
      await onAdded();
    },
  });

  const submit = () => {
    const next = { title: validateTitle(title), amount: validateAmount(amount) };
    setErrors({ ...(next.title ? { title: next.title } : {}), ...(next.amount ? { amount: next.amount } : {}) });
    if (next.title || next.amount) return;
    add.mutate();
  };

  return (
    <form
      noValidate
      aria-label="Add a deduction"
      className="grid grid-cols-1 gap-2 rounded-md border border-dashed border-border p-3 sm:grid-cols-[1fr_8rem_auto] sm:items-start"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div>
        <Input
          aria-label="Deduction title"
          placeholder="Title — e.g. Advance recovery"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="h-9 text-sm"
        />
        {errors.title && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errors.title}</p>}
      </div>
      <div>
        <Input
          aria-label="Deduction amount"
          placeholder="Amount"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="h-9 text-right text-sm"
        />
        {errors.amount && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errors.amount}</p>}
      </div>
      <Button type="submit" size="sm" loading={add.isPending}>
        <Plus aria-hidden className="h-4 w-4" />
        Add deduction
      </Button>
      {add.isError && <div className="sm:col-span-3"><FormAlert>{add.error.message}</FormAlert></div>}
    </form>
  );
}
