import { Outlet } from 'react-router-dom';
import { PageHeading } from '@/components/app-shell';
import { SettingsMenu } from './settings-menu';
import { visibleSettingsGroups } from './settings-sections';
import { useSettingsAccess, useSettingsSummary } from './use-settings-access';

/**
 * Settings: the heading, then the menu beside whichever section is open.
 *
 * On a wide screen the menu stays in view beside the section, held under the top
 * bar so a long list never scrolls it away. Below `lg` there is no room for both:
 * the index shows the menu as the whole page instead, and each section carries a
 * link back to it.
 */
export function SettingsLayout() {
  const access = useSettingsAccess();
  const summary = useSettingsSummary();

  return (
    <>
      <PageHeading
        title="Settings"
        description="Your business, the lists your forms use, who can sign in, and your own account."
      />
      <div className="lg:grid lg:grid-cols-[15.75rem_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="hidden lg:sticky lg:top-[calc(var(--shell-header-h)+1.5rem)] lg:block">
          <SettingsMenu
            groups={visibleSettingsGroups(access)}
            counts={summary.data}
            variant="rail"
            whatsappState={access.whatsappState}
          />
        </div>
        {/* Marked so a wide table here can drop its least-needed columns sooner:
            the menu takes room the window size does not show (globals.css). */}
        <div className="min-w-0" data-settings-content>
          <Outlet />
        </div>
      </div>
    </>
  );
}
