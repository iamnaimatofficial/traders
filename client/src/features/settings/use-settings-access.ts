import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { useWhatsAppStatus } from '@/features/whatsapp/use-whatsapp-status';
import type { WhatsAppState } from '@/features/whatsapp/whatsapp.api';
import { fetchSettingsSummary, settingsSummaryQueryKey } from './settings.api';
import type { SettingsAccess } from './settings-sections';

export interface SettingsAccessState extends SettingsAccess {
  /** Whether the server's WhatsApp switch is still being asked about. */
  whatsappChecking: boolean;
  /** The link state while WhatsApp is on; undefined while it is off or unknown. */
  whatsappState?: WhatsAppState;
}

/**
 * What the signed-in person may open in Settings.
 *
 * WhatsApp is off unless the server it runs on switches it on, so the server is
 * asked, and only for someone who could use the answer: nobody else causes the
 * request at all. With `checkWhatsApp: false` the answer is taken only from what
 * Settings already asked, so a glance at Ctrl K never costs a request.
 */
export function useSettingsAccess({ checkWhatsApp = true }: { checkWhatsApp?: boolean } = {}): SettingsAccessState {
  const { can } = useSession();
  const mayManageWhatsApp = can(PERMISSIONS.WHATSAPP_MANAGE);
  const whatsapp = useWhatsAppStatus({ enabled: mayManageWhatsApp && checkWhatsApp });
  const whatsappOn = mayManageWhatsApp && whatsapp.data?.enabled === true;

  return {
    can,
    whatsappOn,
    whatsappChecking: checkWhatsApp && mayManageWhatsApp && whatsapp.isPending,
    whatsappState: whatsappOn ? whatsapp.data?.state : undefined,
  };
}

/**
 * The numbers beside the lists in the settings menu.
 *
 * A guide rather than something anyone needs to get anywhere, so a failure is
 * not retried and simply leaves the menu without numbers.
 */
export function useSettingsSummary() {
  return useQuery({
    queryKey: settingsSummaryQueryKey,
    queryFn: ({ signal }) => fetchSettingsSummary(signal),
    staleTime: 60_000,
    retry: false,
  });
}
