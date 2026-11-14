import { ChevronLeft, MessageCircle } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ForbiddenState, LoadingState } from '@/components/ui/states';
import { SECTION_SCREENS } from './settings-screens';
import { findSettingsSection } from './settings-sections';
import { useSettingsAccess } from './use-settings-access';

/**
 * One settings section, at `/settings/<slug>`.
 *
 * An address works even when typed or bookmarked, so it is checked here as well
 * as being left out of the menu: a section this person may not use answers with
 * the same "no access" screen as any other page, and an unknown one goes back to
 * Settings. Below `lg`, where the menu is a page of its own, the section opens
 * with a link back to it.
 */
export function SettingsSectionPage() {
  const { slug = '' } = useParams();
  const access = useSettingsAccess();
  const found = findSettingsSection(slug);

  if (!found) return <Navigate replace to="/settings" />;

  const { section } = found;
  const Screen = SECTION_SCREENS[section.slug];
  // Every section has a screen (a test holds that); this is only the type's honesty.
  if (!Screen) return <Navigate replace to="/settings" />;

  let body = <Screen />;
  if (!section.allowed(access.can)) body = <ForbiddenState />;
  else if (section.needsWhatsApp && access.whatsappChecking) body = <LoadingState label="Checking WhatsApp…" />;
  else if (section.needsWhatsApp && !access.whatsappOn) body = <WhatsAppSwitchedOff />;

  return (
    <>
      <Link
        to="/settings"
        className="mb-4 inline-flex items-center gap-1 text-body-sm font-semibold text-accent hover:underline lg:hidden"
      >
        <ChevronLeft aria-hidden className="h-4 w-4" />
        Settings
      </Link>
      {body}
    </>
  );
}

/** WhatsApp runs only where the server switches it on; with it off there is nothing here to set. */
function WhatsAppSwitchedOff() {
  return (
    <Card>
      <CardHeader
        icon={MessageCircle}
        tint="amber"
        title="WhatsApp"
        description="WhatsApp is switched off on this server."
      />
      <CardBody>
        <p className="text-body-sm text-ink-muted">
          It can only be switched on where the app is installed, by whoever set it up.
        </p>
      </CardBody>
    </Card>
  );
}
