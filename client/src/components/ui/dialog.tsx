import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Modal dialog.
 *
 * Built on the native `<dialog>` element so focus trapping, the top layer and
 * inert background content come from the platform rather than a hand-rolled
 * implementation. Escape and backdrop clicks both close it.
 */
export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

export function Dialog({ open, onClose, title, description, children, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  // `cancel` fires for the Escape key; preventing the default keeps React the
  // single owner of open state instead of the DOM closing behind its back.
  const handleCancel = useCallback(
    (event: React.SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      onClose();
    },
    [onClose],
  );

  // Children are mounted only while the dialog is open. A closed native dialog
  // is hidden by the browser, but leaving its form fields and options in the DOM
  // duplicates labels for anything that reads the tree directly.
  if (!open) return <dialog ref={ref} aria-label={title} className="hidden" />;

  return (
    <dialog
      ref={ref}
      onCancel={handleCancel}
      onClose={onClose}
      aria-label={title}
      className={cn(
        'w-[min(42rem,calc(100vw-2rem))] max-w-none rounded-lg border border-border bg-background p-0 text-foreground shadow-2xl',
        'backdrop:bg-foreground/40 open:animate-scale-in',
        className,
      )}
      onClick={(event) => {
        // A click landing on the dialog element itself is a backdrop click:
        // the content sits inside child elements.
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="flex items-start justify-between gap-4 border-b border-border bg-card px-5 py-4">
        <div className="min-w-0">
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </div>
      <div className="max-h-[70vh] overflow-y-auto">{children}</div>
    </dialog>
  );
}
