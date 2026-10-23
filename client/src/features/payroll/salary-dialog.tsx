import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { formatMoney } from '@/lib/format';
import { validateAmount } from './line-validation';
import { setSalary } from './payroll.api';
import type { EmployeePayrollRow } from './payroll.api';

/** Change a fixed salary. Payslips already made keep the salary they were made with. */
export function SalaryDialog({
  open,
  onClose,
  employee,
  currency,
}: {
  open: boolean;
  onClose: () => void;
  employee: EmployeePayrollRow;
  currency: string;
}) {
  const queryClient = useQueryClient();
  const [salary, setSalaryValue] = useState(employee.baseSalary);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => setSalary(employee.userId, salary.trim()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
      onClose();
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={`Salary — ${employee.name}`}
      description={`Currently ${formatMoney(employee.baseSalary, currency)} a month. Payslips already made keep the salary they were made with.`}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validateAmount(salary);
          setError(problem);
          if (!problem) save.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-4 p-5">
          <Field label="Monthly salary" required error={error ?? undefined}>
            {(controlProps) => (
              <Input {...controlProps} inputMode="decimal" value={salary} onChange={(event) => setSalaryValue(event.target.value)} />
            )}
          </Field>
          {save.isError && <FormAlert>{save.error.message}</FormAlert>}
        </div>
        <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save salary'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
