import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/cn';

/**
 * Where a date picker's calendar floats.
 *
 * A calendar opened from a field has to land on top of everything: above a table,
 * above a dialog's scrolling body, never clipped by a card's `overflow`, and never
 * hanging off the edge of a phone. Three decisions follow from that.
 *
 * **The top layer.** Where the browser has the popover API the panel is shown with
 * `showPopover()`, which lifts it out of every ancestor's clipping and stacking.
 * That is also what lets it sit *inside* a modal `<dialog>`: the dialog makes the
 * rest of the page inert, so a panel moved to the end of `<body>` would be
 * unclickable, while this one stays in the dialog's own tree and still escapes its
 * scroll box. Without the API it is an ordinary `position: fixed` box.
 *
 * **Fixed, measured placement.** Opens below the field, flips above when there is
 * not room, and is kept inside the window on both sides. It follows the field when
 * the page or the dialog's body scrolls, so it never floats loose.
 *
 * **A sheet on a phone.** Below `sm` a small box beside a finger is hard to hit.
 * The calendar rises from the bottom edge instead, full width, over a dimmed page.
 *
 * Escape and an outside press close it. Escape is taken before it reaches a
 * dialog, so closing a calendar does not throw away the half-filled form under it.
 */

export interface PickerPopoverProps {
  /** The field the panel opens from. Presses inside it do not count as "outside". */
  anchorRef: RefObject<HTMLElement | null>;
  /** Names the panel for assistive technology. */
  label: string;
  /** Why it closed: Escape means focus should go back to the field; a press elsewhere means it should not. */
  onClose: (reason: 'escape' | 'outside') => void;
  children: ReactNode;
  className?: string;
}

const GAP = 8;

/**
 * Whether the browser can lift an element into the top layer. Asked of the
 * prototype rather than assumed: an element given the `popover` attribute by a
 * browser (or a test DOM) that knows the attribute but never shows the element is
 * left hidden for good.
 */
const supportsPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
const POPOVER = supportsPopover ? ('manual' as const) : undefined;

export function PickerPopover({ anchorRef, label, onClose, children, className }: PickerPopoverProps) {
  const wide = useMediaQuery('(min-width: 640px)');
  const shellRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  // Lift the shell into the top layer, then place it. Written to the DOM rather than
  // held in state: the position is a measurement of the page, not something a
  // render should depend on, and it must be right before the first paint.
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    if (typeof shell.showPopover === 'function') {
      try {
        shell.showPopover();
      } catch {
        // Already shown, or refused: it still works as a fixed box without the attribute.
        shell.removeAttribute('popover');
      }
    }

    const anchor = anchorRef.current;
    if (!wide || !anchor) return;

    const place = () => {
      const field = anchor.getBoundingClientRect();
      const width = shell.offsetWidth;
      const height = shell.offsetHeight;
      const room = window.innerHeight - field.bottom - GAP;
      const above = room < height && field.top - GAP > room;

      const top = above ? field.top - height - GAP : field.bottom + GAP;
      const left = Math.min(field.left, window.innerWidth - width - GAP);

      shell.style.top = `${Math.max(GAP, Math.min(top, window.innerHeight - height - GAP))}px`;
      shell.style.left = `${Math.max(GAP, left)}px`;
      shell.style.transformOrigin = above ? 'bottom left' : 'top left';
    };

    place();
    window.addEventListener('resize', place);
    // Capture: a scroll inside a dialog's body does not bubble to the window.
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorRef, wide]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const shell = shellRef.current;
      if (!shell || shell.contains(target) || anchorRef.current?.contains(target)) {
        // On a phone the shell is the dimmed page behind the sheet, so a press on
        // the shell itself (not its panel) is a press outside.
        if (!(shell && target === shell && !wide)) return;
      }
      onCloseRef.current('outside');
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Taken here, ahead of a dialog around the field: the calendar is the
      // innermost thing open, so it is the one Escape closes.
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current('escape');
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchorRef, wide]);

  if (!wide) {
    return (
      <div
        ref={shellRef}
        popover={POPOVER}
        className="fixed inset-0 z-overlay m-0 flex h-auto max-h-none w-auto max-w-none items-end justify-center overflow-hidden border-0 bg-overlay/40 p-0 animate-fade-in"
      >
        <div
          role="dialog"
          aria-label={label}
          className={cn(
            'w-full max-w-sm rounded-t-xl border border-b-0 border-line bg-surface pb-[env(safe-area-inset-bottom)] text-ink shadow-2xl',
            'animate-slide-up',
            className,
          )}
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={shellRef}
      popover={POPOVER}
      role="dialog"
      aria-label={label}
      className={cn(
        'fixed z-dropdown m-0 h-auto w-auto overflow-visible rounded-lg border border-line bg-surface p-0 text-ink shadow-xl animate-scale-in',
        className,
      )}
      style={{ inset: 'auto', top: 0, left: 0 }}
    >
      {children}
    </div>
  );
}
