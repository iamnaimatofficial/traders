import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './button';

export type SaveState = 'clean' | 'dirty' | 'saving' | 'saved';

const STATUS: Record<SaveState, string> = {
  clean: 'All changes saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
};

/**
 * The foot of a settings form: where it stands, and the two things to do about it.
 *
 * The status is a polite live region, so "Saved" is announced without moving
 * focus. Discard and Save are both disabled while there is nothing to discard or
 * save: a button that does nothing when pressed is worse than one that says so.
 * Belongs inside the `<form>`, whose submit the Save button is.
 */
export function SaveBar({ state, onDiscard }: { state: SaveState; onDiscard: () => void }) {
  const dirty = state === 'dirty';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-panel border-t border-line-subtle bg-surface-sunken px-5 py-3">
      <p
        role="status"
        className={cn('inline-flex items-center gap-2 text-body-sm font-medium', dirty ? 'text-warning' : 'text-ink-muted')}
      >
        {dirty && <span aria-hidden className="h-2 w-2 rounded-full bg-warning-solid" />}
        {(state === 'clean' || state === 'saved') && <Check aria-hidden className="h-4 w-4 text-success" />}
        {STATUS[state]}
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" disabled={!dirty} onClick={onDiscard}>
          Discard
        </Button>
        <Button type="submit" loading={state === 'saving'} disabled={!dirty}>
          Save changes
        </Button>
      </div>
    </div>
  );
}
