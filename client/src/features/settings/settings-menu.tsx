import { useId } from 'react';
import { ChevronRight } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { Badge } from '@/components/ui/card';
import { IconChip } from '@/components/ui/icon-chip';
import { cn } from '@/lib/cn';
import type { WhatsAppState } from '@/features/whatsapp/whatsapp.api';
import type { SettingsSummary } from './settings.api';
import type { SettingsGroup } from './settings-sections';

type MenuVariant = 'rail' | 'list';

interface MenuProps {
  groups: SettingsGroup[];
  counts?: SettingsSummary;
  /** `rail` sits beside the open section on a wide screen; `list` is the whole page on a phone. */
  variant: MenuVariant;
  whatsappState?: WhatsAppState;
}

/**
 * The settings sections, grouped by what they look after.
 *
 * Each group colours its icons alike, so the menu reads as areas rather than as
 * fifteen equal lines. The numbers come from one summary request; while it is
 * loading, or if it failed, the menu shows none: they are a guide, never what
 * anyone needs in order to get somewhere.
 */
export function SettingsMenu({ groups, ...rest }: MenuProps) {
  return (
    <nav aria-label="Settings sections" className="rounded-panel border border-line bg-surface p-2 shadow-panel">
      {groups.map((group) => (
        <MenuGroup key={group.id} group={group} {...rest} />
      ))}
    </nav>
  );
}

function MenuGroup({ group, counts, variant, whatsappState }: Omit<MenuProps, 'groups'> & { group: SettingsGroup }) {
  const headingId = useId();
  const linked = whatsappState === 'CONNECTED';

  return (
    <div className="pt-1 first:pt-0">
      <p id={headingId} className="px-2.5 pb-1.5 pt-2.5 text-caption font-semibold text-ink-muted">
        {group.label}
      </p>
      <ul aria-labelledby={headingId} className="grid gap-0.5">
        {group.sections.map((section) => {
          const count = section.countKey ? counts?.[section.countKey] : undefined;

          return (
            <li key={section.slug}>
              <NavLink
                to={`/settings/${section.slug}`}
                className={({ isActive }) =>
                  cn(
                    'relative flex items-center gap-2.5 rounded-control px-2 text-body-sm font-medium text-ink transition-colors hover:bg-surface-sunken',
                    variant === 'list' ? 'min-h-11 py-2' : 'py-1.5',
                    // The open section: raised, ringed, and marked with the
                    // emerald bar the sidebar uses for the current page.
                    isActive &&
                      variant === 'rail' &&
                      'bg-surface-sunken font-semibold ring-1 ring-inset ring-line before:absolute before:-left-2 before:bottom-2 before:top-2 before:w-[3px] before:rounded-r-full before:bg-accent-solid',
                  )
                }
              >
                <IconChip icon={section.icon} tint={group.tint} size="sm" />
                <span className="min-w-0 flex-1 truncate">{section.label}</span>
                {/* The spaces keep the link's spoken name apart: "Units 12", not "Units12". */}
                {count !== undefined && (
                  <>
                    {' '}
                    <span className="text-caption font-semibold tabular text-ink-muted">{count}</span>
                  </>
                )}
                {section.needsWhatsApp && whatsappState && (
                  <>
                    {' '}
                    <Badge tone={linked ? 'success' : 'warning'}>{linked ? 'Linked' : 'Not linked'}</Badge>
                  </>
                )}
                {variant === 'list' && <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-subtle" />}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
