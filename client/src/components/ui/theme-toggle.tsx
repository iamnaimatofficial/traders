import { useRef } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useTheme } from '@/lib/theme';
import type { ThemePreference } from '@/lib/theme';

/**
 * The theme control: a three-way segmented picker for light, dark and system.
 *
 * Three explicit choices rather than a two-state switch, because "follow the
 * OS" is a real answer and a switch cannot express it — once a switch is
 * touched, the OS is silently abandoned forever with no way back short of
 * clearing site data.
 *
 * A cycling single button was rejected for the same reason a switch was: the
 * user cannot see what the options are, cannot reach a known state in one
 * action, and the label has to change under the pointer.
 *
 * ARIA: this is a radio group, not a toolbar of toggle buttons — the three
 * options are mutually exclusive and exactly one is always chosen. That brings
 * the roving tabindex below with it: the group is one tab stop and the arrow
 * keys move within it, which is what a radio group is required to do and what
 * keeps the header from growing three tab stops.
 */

const OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string; Icon: typeof Sun }> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export function ThemeToggle({ className }: { className?: string }) {
  const { preference, resolved, setPreference } = useTheme();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const selectAt = (index: number) => {
    // Wraps at both ends, so ArrowLeft on the first option lands on the last.
    const at = (index + OPTIONS.length) % OPTIONS.length;
    const next = OPTIONS[at];
    if (!next) return;
    setPreference(next.value);
    // Selection follows focus in a radio group, so the new choice must also
    // take focus — otherwise the arrow keys move the checked state out from
    // under the focused element and the two disagree.
    buttons.current[at]?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        selectAt(index + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        selectAt(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        selectAt(0);
        break;
      case 'End':
        event.preventDefault();
        selectAt(OPTIONS.length - 1);
        break;
      default:
        break;
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn('inline-flex shrink-0 items-center gap-0.5 rounded-md border border-line p-0.5', className)}
    >
      {OPTIONS.map((option, index) => {
        const checked = preference === option.value;

        return (
          <button
            key={option.value}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            // The group is one tab stop: only the checked option is reachable
            // with Tab, and the arrow keys move from there.
            tabIndex={checked ? 0 : -1}
            onClick={() => setPreference(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            // `System` resolves to one of the other two, and which one is not
            // visible from the icon. The tooltip says so; the sr-only label
            // below carries the same fact to a screen reader.
            title={
              option.value === 'system' ? `System theme (currently ${resolved})` : `${option.label} theme`
            }
            className={cn(
              'grid h-7 w-7 place-items-center rounded transition',
              checked
                ? 'bg-surface-sunken text-ink shadow-sm'
                : 'text-ink-subtle hover:bg-surface-sunken hover:text-ink',
            )}
          >
            <option.Icon aria-hidden className="h-4 w-4" />
            <span className="sr-only">
              {option.value === 'system' ? `System theme, currently ${resolved}` : `${option.label} theme`}
            </span>
          </button>
        );
      })}
    </div>
  );
}
