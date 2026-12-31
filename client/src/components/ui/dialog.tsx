import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Modal dialog.
 *
 * Built on the native `<dialog>` element so focus trapping, the top layer and
 * inert background content come from the platform rather than a hand-rolled
 * implementation. Escape closes it; a backdrop click does not.
 *
 * The body scrolls; the header and footer do not. Previously the footer was
 * passed in as part of `children` and therefore lived inside the scrolling
 * region, so on a long form the submit button scrolled out of sight — the one
 * control the user was looking for.
 */

const SIZES = {
  sm: 'w-[min(26rem,calc(100vw-2rem))]',
  md: 'w-[min(42rem,calc(100vw-2rem))]',
  lg: 'w-[min(56rem,calc(100vw-2rem))]',
  xl: 'w-[min(72rem,calc(100vw-2rem))]',
} as const;

/**
 * How many dialogs are currently holding the background still.
 *
 * A counter rather than a boolean: the sale screen can open a picker over a
 * form, and the inner one closing must not hand scrolling back while the outer
 * one is still up.
 */
let openDialogCount = 0;

/**
 * Stops the page behind a modal from scrolling.
 *
 * `showModal()` puts the dialog in the top layer and makes the rest of the
 * document inert, but it does not lock scrolling — so a long page kept its own
 * scrollbar next to the dialog's, and a wheel gesture aimed at the dialog moved
 * the page behind it. Two scrollbars side by side is also simply confusing about
 * which one is yours.
 *
 * The scrollbar's width is replaced as padding so locking does not shift the
 * layout sideways by the width of the bar that just disappeared.
 */
function useBackgroundScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;

    openDialogCount += 1;
    const { body } = document;

    if (openDialogCount === 1) {
      const gap = window.innerWidth - document.documentElement.clientWidth;
      body.dataset.scrollLocked = 'true';
      body.style.overflow = 'hidden';
      if (gap > 0) body.style.paddingRight = `${gap}px`;
    }

    return () => {
      openDialogCount -= 1;
      if (openDialogCount === 0) {
        delete body.dataset.scrollLocked;
        body.style.removeProperty('overflow');
        body.style.removeProperty('padding-right');
      }
    };
  }, [active]);
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Rendered outside the scrolling body, so it is always reachable. */
  footer?: ReactNode;
  /** Buttons beside the title, before the close button. */
  headerActions?: ReactNode;
  size?: keyof typeof SIZES;
  className?: string;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  headerActions,
  size = 'md',
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackgroundScrollLock(open);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  // `cancel` fires for the Escape key; preventing the default keeps React the
  // single owner of open state instead of the DOM closing behind its back.
  //
  // A click on the backdrop deliberately does nothing. These dialogs hold work
  // in progress — a half-entered payment, a product being edited — and a stray
  // click just outside the panel used to discard it with no warning and no way
  // back. Leaving is now an explicit act: Cancel, the close button, or Escape.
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
        // `open:flex` rather than a bare `flex`: author styles outrank the user
        // agent's `dialog:not([open]) { display: none }`, so an unconditional
        // display would render the dialog for the frame before `showModal()`
        // runs.
        'max-h-[calc(100dvh-2rem)] max-w-none flex-col rounded-lg border border-line bg-canvas p-0 text-ink shadow-2xl open:flex',
        // Below `sm` a centred box wastes the edges of a narrow screen and puts
        // the footer mid-viewport. Pinned to the bottom instead, full width, so
        // the primary action sits where a thumb already is.
        'max-sm:mb-0 max-sm:mt-auto max-sm:max-h-[88dvh] max-sm:w-full max-sm:rounded-b-none',
        'backdrop:bg-overlay/40 open:animate-scale-in',
        SIZES[size],
        className,
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line bg-surface px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-h2">{title}</h2>
          {description && <p className="mt-0.5 text-body-sm text-ink-muted">{description}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {headerActions}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid grid-cols-1 h-9 w-9 shrink-0 place-items-center rounded-md text-ink-muted transition hover:bg-surface-sunken hover:text-ink"
          >
            <X aria-hidden className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* `min-h-0` is what allows this to shrink inside the flex column; without
          it the body refuses to scroll and the dialog overflows the viewport. */}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>

      {footer && <div className="shrink-0 border-t border-line bg-surface px-5 py-4">{footer}</div>}
    </dialog>
  );
}

/**
 * The summary strip at the top of a ledger or history dialog.
 *
 * Deliberately not a table: the payments screen locates its ledger table with
 * `closest('table')` specifically to exclude this strip, so making it tabular
 * would capture the wrong element.
 */
export function DialogStatStrip({
  items,
  extra,
}: {
  items: { label: string; value: ReactNode }[];
  extra?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line bg-surface-sunken px-5 py-4 text-body-sm">
      {items.map((item) => (
        <span key={item.label} className="grid grid-cols-1 gap-0.5">
          <span className="overline">{item.label}</span>
          <span className="tabular font-semibold text-ink">{item.value}</span>
        </span>
      ))}
      {extra}
    </div>
  );
}
