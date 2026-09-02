import type { FormEventHandler, ReactNode } from 'react';
import { Button } from './button';
import { Dialog } from './dialog';
import { FormAlert } from './field';

/**
 * Dialog wrapping a form, with the submit/cancel footer and the form-level
 * error banner in one place. Every create/edit dialog in the app uses it, so
 * duplicate-submit protection and error surfacing behave identically.
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  onSubmit,
  submitLabel,
  pendingLabel,
  isPending,
  submitDisabled,
  formError,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  onSubmit: FormEventHandler<HTMLFormElement>;
  submitLabel: string;
  pendingLabel: string;
  isPending: boolean;
  submitDisabled?: boolean;
  formError?: string | null;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      <form noValidate onSubmit={onSubmit}>
        <div className="grid gap-5 p-5 sm:grid-cols-2">
          {children}
          {formError && (
            <div className="sm:col-span-2">
              <FormAlert>{formError}</FormAlert>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={isPending} disabled={submitDisabled}>
            {isPending ? pendingLabel : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Checkbox row used for the `active` flag, which every master record has. */
export function ActiveToggle({
  register,
  disabled,
  hint,
}: {
  register: Record<string, unknown>;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <label className="flex items-center gap-2.5 text-sm font-medium sm:col-span-2">
      <input
        type="checkbox"
        disabled={disabled}
        className="h-4 w-4 rounded border-input accent-primary disabled:opacity-50"
        {...register}
      />
      Active
      <span className="text-xs font-normal text-muted-foreground">
        {hint ?? 'Inactive records stay in history but cannot be selected for new work.'}
      </span>
    </label>
  );
}
