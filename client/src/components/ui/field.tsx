import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/**
 * Form primitives.
 *
 * `Field` owns the label/description/error wiring so every form in the app is
 * accessible by construction: the control receives an id, `aria-describedby`
 * points at the description and error, and `aria-invalid` is set when the field
 * has failed validation.
 */

const CONTROL_BASE =
  'w-full rounded-md border border-input bg-card px-3 text-sm text-foreground transition ' +
  'placeholder:text-muted-foreground focus:border-ring disabled:cursor-not-allowed disabled:bg-muted ' +
  'aria-[invalid=true]:border-destructive';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(CONTROL_BASE, 'h-11', className)} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...props },
  ref,
) {
  return <select ref={ref} className={cn(CONTROL_BASE, 'h-11', className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...props },
  ref,
) {
  return <textarea ref={ref} className={cn(CONTROL_BASE, 'min-h-24 resize-y py-2.5', className)} {...props} />;
});

export interface FieldProps {
  label: string;
  /** Rendered as a function so the control receives the generated ids. */
  children: (controlProps: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean | undefined;
  }) => ReactNode;
  error?: string;
  description?: string;
  required?: boolean;
  className?: string;
}

export function Field({ label, children, error, description, required, className }: FieldProps) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('grid gap-1.5', className)}>
      {/* The required marker sits outside the <label> so the control's
          accessible name stays exactly the label text, with no stray asterisk. */}
      <div className="flex items-center gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        {required && (
          <span className="text-sm text-destructive" aria-hidden>
            *
          </span>
        )}
      </div>

      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}

      {description && !error && (
        <p id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </p>
      )}

      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Inline form-level message, used for errors that belong to no single field. */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
      {children}
    </div>
  );
}
