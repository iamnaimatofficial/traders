import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CornerDownLeft, Plus, ReceiptText, Search, Undo2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { fetchInvoices } from '@/features/invoices/invoices.api';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import { visibleSettingsGroups } from '@/features/settings/settings-sections';
import { useSettingsAccess } from '@/features/settings/use-settings-access';
import { NAV_GROUPS } from './nav-model';
import type { NavItem } from './nav-model';

/**
 * The command palette.
 *
 * Two things only, both of which do real work:
 *   - jump to any screen the current user may open;
 *   - look up an invoice by number or customer and open it.
 *
 * Customers and products are deliberately absent. Neither has a detail route, so
 * a result for one could only dump the operator on an unfiltered list — a result
 * that looks like a destination and is not. The repo's rule is that nothing
 * ships without behaviour, and that applies inside this component too.
 *
 * Built on the native `<dialog>` element, like `ui/dialog.tsx`: the platform
 * supplies the focus trap, the top layer and an inert background, none of which
 * a div-based overlay gets for free.
 */

interface Command {
  id: string;
  label: string;
  /** Second line, e.g. the customer and total on an invoice result. */
  detail?: string;
  hint?: string;
  icon: LucideIcon;
  to: string;
}

const MIN_QUERY = 2;

export function CommandPalette({
  open,
  onClose,
  canSee,
}: {
  open: boolean;
  onClose: () => void;
  canSee: (item: NavItem) => boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label="Command palette"
      // `onCancel` is Escape. Prevented so React stays the owner of `open`
      // rather than the element closing itself behind our state.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        'mx-auto mt-[12vh] w-[min(38rem,calc(100vw-2rem))] max-w-none rounded-xl border border-line bg-surface-raised p-0',
        'text-ink shadow-2xl backdrop:bg-overlay/40 open:animate-scale-in',
      )}
    >
      {/*
        The search state lives in the child, which is mounted only while the
        palette is open. Each session therefore starts with an empty query and
        the first result highlighted, without an effect writing state back after
        a render has already happened.
      */}
      {open && <PaletteContent onClose={onClose} canSee={canSee} />}
    </dialog>
  );
}

function PaletteContent({ onClose, canSee }: { onClose: () => void; canSee: (item: NavItem) => boolean }) {
  const navigate = useNavigate();
  const listboxId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const debounced = useDebouncedValue(query.trim(), 200);
  const searchable = debounced.length >= MIN_QUERY;

  // Only searches once the operator has typed enough to mean something; a
  // one-character query would fetch the whole invoice book on every keystroke.
  const invoices = useQuery({
    queryKey: ['command-palette', 'invoices', debounced],
    queryFn: ({ signal }) =>
      fetchInvoices(
        { search: debounced, customerId: 'all', areaId: 'all', invoiceStatus: 'all', page: 1, pageSize: 6 },
        signal,
      ),
    enabled: searchable,
  });

  const destinations = useMemo<Command[]>(() => {
    const term = query.trim().toLowerCase();
    return NAV_GROUPS.flatMap((group) => group.items)
      .filter((item) => item.available && canSee(item))
      .filter(
        (item) =>
          term === '' ||
          item.label.toLowerCase().includes(term) ||
          (item.keywords ?? []).some((keyword) => keyword.includes(term)),
      )
      .map((item) => ({ id: `nav:${item.to}`, label: item.label, icon: item.icon, to: item.to, hint: 'Go to' }));
  }, [query, canSee]);

  const actions = useMemo<Command[]>(() => {
    const term = query.trim().toLowerCase();
    // Each is offered only to somebody who can do it.
    const all: (Command & { needs: Permission })[] = [
      { id: 'action:new-sale', label: 'New sale', icon: Plus, to: '/sales-invoices/new', hint: 'Action', needs: PERMISSIONS.INVOICES_CREATE },
      { id: 'action:new-return', label: 'New return', icon: Undo2, to: '/sales-returns/new', hint: 'Action', needs: PERMISSIONS.RETURNS_CREATE },
    ];
    return all
      .filter((command) => canSee({ to: '', label: '', icon: command.icon, available: true, anyOf: [command.needs] }))
      .filter((command) => term === '' || command.label.toLowerCase().includes(term));
  }, [query, canSee]);

  const invoiceResults = useMemo<Command[]>(() => {
    if (!searchable) return [];
    return (invoices.data?.data ?? []).map((invoice) => ({
      id: `invoice:${invoice.id}`,
      label: invoice.invoiceNumber,
      detail: `${invoice.customerName} · ${formatMoney(invoice.total)} · ${formatDate(invoice.date)}`,
      icon: ReceiptText,
      to: `/sales-invoices/${invoice.id}`,
      hint: 'Invoice',
    }));
  }, [invoices.data, searchable]);

  const { can, whatsappOn } = useSettingsAccess({ checkWhatsApp: false });
  const settingsResults = useMemo<Command[]>(() => {
    const term = query.trim().toLowerCase();
    // Only once something is typed: fifteen sections would bury the screens that
    // greet an empty palette.
    if (term === '') return [];
    return visibleSettingsGroups({ can, whatsappOn })
      .flatMap((group) => group.sections)
      .filter(
        (section) =>
          section.label.toLowerCase().includes(term) || section.keywords.some((keyword) => keyword.includes(term)),
      )
      .map((section) => ({
        id: `settings:${section.slug}`,
        label: section.label,
        icon: section.icon,
        to: `/settings/${section.slug}`,
        hint: 'Settings',
      }));
  }, [query, can, whatsappOn]);

  const commands = useMemo(
    () => [...actions, ...destinations, ...settingsResults, ...invoiceResults],
    [actions, destinations, settingsResults, invoiceResults],
  );

  // Clamped during render rather than corrected afterwards in an effect: results
  // arrive asynchronously, and an effect would briefly render a highlight
  // pointing past the end of the list before fixing it.
  const activeIndex = commands.length === 0 ? 0 : Math.min(active, commands.length - 1);

  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    navigate(command.to);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(commands.length === 0 ? 0 : (activeIndex + 1) % commands.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(commands.length === 0 ? 0 : (activeIndex - 1 + commands.length) % commands.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(commands[activeIndex]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(commands.length - 1, 0));
    }
  };

  return (
    <div onKeyDown={onKeyDown}>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search aria-hidden className="h-4 w-4 shrink-0 text-ink-subtle" />
        <input
          // Autofocus is correct here and nowhere else: the palette exists to be
          // typed into the instant it opens, and the native dialog has already
          // trapped focus inside it.
          autoFocus
          type="text"
          role="combobox"
          aria-expanded
          aria-controls={listboxId}
          aria-activedescendant={commands[activeIndex] ? `${listboxId}-${activeIndex}` : undefined}
          aria-label="Search screens and invoices"
          placeholder="Search screens and invoices…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          className="h-12 w-full border-0 bg-transparent text-body outline-none placeholder:text-ink-subtle focus-visible:outline-none"
        />
        <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 text-overline text-ink-subtle sm:block">
          Esc
        </kbd>
      </div>

      <ul id={listboxId} role="listbox" aria-label="Results" className="max-h-[min(24rem,60vh)] overflow-y-auto p-2">
        {commands.length === 0 && (
          <li className="px-3 py-8 text-center text-body-sm text-ink-muted">
            {invoices.isFetching ? 'Searching…' : `No matches for “${query.trim()}”.`}
          </li>
        )}

        {commands.map((command, index) => {
          const Icon = command.icon;
          const isActive = index === activeIndex;
          return (
            <li key={command.id} id={`${listboxId}-${index}`} role="option" aria-selected={isActive}>
              <button
                type="button"
                tabIndex={-1}
                onMouseMove={() => setActive(index)}
                onClick={() => run(command)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition',
                  isActive ? 'bg-accent-surface text-accent' : 'text-ink hover:bg-surface-sunken',
                )}
              >
                <Icon aria-hidden className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{command.label}</span>
                  {command.detail && (
                    <span className="block truncate text-caption text-ink-muted">{command.detail}</span>
                  )}
                </span>
                {command.hint && <span className="shrink-0 text-overline text-ink-subtle">{command.hint}</span>}
                {isActive && <CornerDownLeft aria-hidden className="h-3.5 w-3.5 shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
