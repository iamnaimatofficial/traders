import { useId } from 'react';
import type { FormEventHandler, ReactNode } from 'react';
import { Button } from './button';
import { Dialog } from './dialog';
import type { DialogProps } from './dialog';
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
  size = 'md',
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
  /** Widen it for a form that carries a repeating row, such as selling units. */
  size?: DialogProps['size'];
  children: ReactNode;
}) {
  const formId = useId();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      /*
       * The footer is handed to Dialog rather than nested inside the form, so it
       * sits outside the scrolling body and stays reachable on a long form. The
       * submit button therefore lives outside its `<form>` and is associated by
       * the `form` attribute instead — which submits identically, including on
       * Enter from within a field.
       *
       * Cancel comes first in the DOM and Submit last, deliberately: two screens
       * disambiguate a dialog's confirm button from a same-named page action
       * with `getAllByRole(...).at(-1)`.
       */
      footer={
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isPending} disabled={submitDisabled}>
            {isPending ? pendingLabel : submitLabel}
          </Button>
        </div>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit}>
        <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-2">
          {children}
          {formError && (
            <div className="md:col-span-2">
              <FormAlert>{formError}</FormAlert>
            </div>
          )}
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
    <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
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
