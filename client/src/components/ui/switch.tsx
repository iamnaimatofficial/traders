import { cn } from '@/lib/cn';

/**
 * An on/off control that acts the moment it is pressed.
 *
 * Distinct from the checkbox in `form-dialog`: that one records an intention
 * that a Save button later carries out, while this one *is* the action. Use it
 * where there is no form to submit — a row in a table, a setting that applies at
 * once — and a checkbox where there is.
 *
 * `role="switch"` rather than a styled checkbox, so a screen reader announces
 * "on"/"off" instead of "checked". State is carried three ways — `aria-checked`,
 * the knob's position and the caller's own text beside it — because a control
 * whose only difference is its colour is unreadable to a good number of the
 * people who will use it.
 */
export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /**
   * Accessible name. Required: a switch in a table cell has no visible label of
   * its own, and "on/off" with no subject is not an answer to "on what?".
   */
  label: string;
  disabled?: boolean;
  /** True while the change is being saved, so the control can say it is working. */
  busy?: boolean;
  className?: string;
}

export function Switch({ checked, onChange, label, disabled = false, busy = false, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2',
        checked ? 'border-transparent bg-success' : 'border-line bg-surface-sunken',
        (disabled || busy) && 'cursor-not-allowed opacity-60',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'h-4 w-4 rounded-full bg-surface shadow-sm transition-transform',
          checked ? 'translate-x-[1.125rem]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}
