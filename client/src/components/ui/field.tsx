import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { Callout } from './callout';

/**
 * Form primitives.
 *
 * `Field` owns the label/description/error wiring so every form in the app is
 * accessible by construction: the control receives an id, `aria-describedby`
 * points at the description and error, and `aria-invalid` is set when the field
 * has failed validation.
 */

const CONTROL_BASE =
  // Sunken at rest, lifting to the surface on focus. The border stays the 3:1
  // control border: it is what identifies the field.
  'w-full rounded-control border border-input bg-surface-sunken px-3 text-sm text-ink shadow-sunken transition ' +
  'placeholder:text-ink-subtle focus:bg-surface disabled:cursor-not-allowed disabled:opacity-60 ' +
  'aria-[invalid=true]:border-danger';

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
    required: boolean | undefined;
  }) => ReactNode;
  error?: string;
  description?: string;
  required?: boolean;
  /**
   * Draws the asterisk beside a required field's label. On by default. A form
   * where every field is required, like sign-in, can turn it off: a mark on
   * every line says nothing. The control is told it is required either way.
   */
  requiredMark?: boolean;
  /**
   * Hides the label visually while keeping it as the control's accessible name.
   * For controls whose meaning is already carried by a column header — the
   * per-line inputs on the sale screen — where a repeated visible label is noise
   * on screen but still required by a screen reader.
   */
  labelHidden?: boolean;
  /** Column span inside a two-column form grid. */
  span?: 1 | 'full';
  /**
   * `row` puts the label and its help on the left and the control on the right,
   * from `md` up: a settings form where each line says what it changes before
   * asking for a value. Below `md` it stacks like `stack`.
   */
  layout?: 'stack' | 'row';
  className?: string;
}

/**
 * A titled group of fields inside a long form.
 *
 * A settings form with ten controls in one undifferentiated grid gives the eye
 * nothing to navigate by; grouping them under headings turns it into three short
 * forms. The heading is a real `<h2>` inside an `aria-labelledby` section, so the
 * grouping is available to a screen reader's landmark list rather than being
 * purely visual.
 *
 * Owns the two-column grid itself, at `md` — the same breakpoint `Field`'s
 * `span="full"` uses. A grid that splits at `sm` while its full-width fields
 * only span from `md` leaves those fields occupying one of two columns between
 * 640px and 768px.
 */
export function FormSection({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className={cn('grid gap-4', className)}>
      <div className="grid grid-cols-1 gap-0.5">
        <h2 id={headingId} className="text-sm font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {description && <p className="text-caption text-ink-muted">{description}</p>}
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">{children}</div>
    </section>
  );
}

/**
 * One line of a settings form that is not a single labelled control — a list of
 * phone numbers, a logo, a checkbox with its explanation — laid out like a
 * `Field` with `layout="row"`: what it is on the left, the controls on the right.
 * `titleId` lets a list inside name itself after the title.
 */
export function SettingRow({
  title,
  titleId,
  description,
  children,
}: {
  title: string;
  titleId?: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5 md:grid-cols-[13.5rem_minmax(0,1fr)] md:gap-x-6">
      <div className="grid content-start gap-1">
        <p id={titleId} className="text-sm font-medium text-foreground">
          {title}
        </p>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="grid content-start gap-2">{children}</div>
    </div>
  );
}

export function Field({
  label,
  children,
  error,
  description,
  required,
  requiredMark = true,
  labelHidden,
  span,
  layout = 'stack',
  className,
}: FieldProps) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  // The description is not rendered while an error is showing, so it must not be
  // referenced either. Pointing `aria-describedby` at an id that is absent from
  // the document leaves a screen reader announcing nothing for that reference.
  const describedBy = [error ? undefined : descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  // The required marker sits outside the <label> so the control's accessible
  // name stays exactly the label text, with no stray asterisk.
  const labelRow = (
    <div className={cn('flex items-center gap-0.5', labelHidden && 'sr-only')}>
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {required && requiredMark && (
        <span className="text-sm text-destructive" aria-hidden>
          *
        </span>
      )}
    </div>
  );

  // `required` is forwarded rather than only drawn as an asterisk: the marker is
  // aria-hidden, so without this a screen reader is never told the field is
  // mandatory.
  const control = children({
    id,
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : undefined,
    required: required || undefined,
  });

  const help = description && !error && (
    <p id={descriptionId} className="text-xs text-muted-foreground">
      {description}
    </p>
  );

  const problem = error && (
    <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
      {error}
    </p>
  );

  if (layout === 'row') {
    return (
      <div className={cn('grid gap-1.5 md:grid-cols-[13.5rem_minmax(0,1fr)] md:gap-x-6', className)}>
        <div className="grid content-start gap-1">
          {labelRow}
          {help}
        </div>
        <div className="grid content-start gap-1.5">
          {control}
          {problem}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('grid gap-1.5', span === 'full' && 'md:col-span-2', className)}>
      {labelRow}
      {control}
      {help}
      {problem}
    </div>
  );
}

/**
 * Inline form-level message, for errors that belong to no single field.
 *
 * Kept as its own export, with its own name and alert role, because roughly ten
 * call sites depend on both. It is now a thin wrapper so its tint comes from the
 * same tokens as every other status surface in the app.
 */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <Callout tone="danger" size="md" icon={false} role="alert">
      {children}
    </Callout>
  );
}
