import { Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@/features/auth/permissions';
import { BusinessCard } from '@/features/business/business-card';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useMediaQuery } from '@/lib/use-media-query';
import { SettingsMenu } from './settings-menu';
import { firstVisibleSection, visibleSettingsGroups } from './settings-sections';
import { useSettingsAccess, useSettingsSummary } from './use-settings-access';

/** Tailwind's `lg`: from here the menu sits beside the section rather than filling the page. */
const WIDE_SCREEN = '(min-width: 1024px)';

/**
 * `/settings` itself.
 *
 * On a wide screen the menu is already beside the content, so an empty page next
 * to it would be a dead end: Settings opens on the first section this person can
 * use. On a phone the menu is the page, and each section opens on its own screen.
 */
export function SettingsIndex() {
  const wide = useMediaQuery(WIDE_SCREEN);
  const access = useSettingsAccess();
  const summary = useSettingsSummary();
  // Open to everyone signed in, like the letterhead it describes; only someone
  // who may change it is offered the way in.
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    enabled: !wide,
  });

  if (wide) return <Navigate replace to={`/settings/${firstVisibleSection(access).slug}`} />;

  return (
    <div className="grid gap-4 lg:hidden">
      {business.data && (
        <BusinessCard
          compact
          settings={business.data}
          editTo={access.can(PERMISSIONS.BUSINESS_MANAGE) ? '/settings/business' : undefined}
        />
      )}
      <SettingsMenu
        groups={visibleSettingsGroups(access)}
        counts={summary.data}
        variant="list"
        whatsappState={access.whatsappState}
      />
    </div>
  );
}
