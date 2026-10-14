import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { fetchWhatsAppStatus, whatsAppStatusQueryKey } from './whatsapp.api';

/**
 * Whether a "send on WhatsApp" control should appear at all.
 *
 * True only when this server has WhatsApp switched on *and* the signed-in user may
 * send. On the hosted copy, or for a role without the permission, the answer is no
 * and the screen looks exactly as it did before WhatsApp existed — a button that
 * can only refuse is worse than none.
 *
 * Not "is it connected right now": a message can be queued while the connection is
 * down and goes when it returns, so being disconnected is no reason to hide the
 * button. Unlike the status shown in Settings, this does not poll.
 */
export function useWhatsAppAvailable(): boolean {
  const { can } = useSession();
  const allowed = can(PERMISSIONS.WHATSAPP_SEND);

  const status = useQuery({
    queryKey: whatsAppStatusQueryKey,
    queryFn: ({ signal }) => fetchWhatsAppStatus(signal),
    enabled: allowed,
    // Whether it is switched on does not change while the app is open.
    staleTime: 5 * 60_000,
    retry: false,
  });

  return allowed && status.data?.enabled === true;
}
