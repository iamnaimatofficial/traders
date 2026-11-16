import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchWhatsAppSettings, messagePreviewQueryKey, updateWhatsAppSettings, whatsAppSettingsQueryKey } from './whatsapp.api';

/** The WhatsApp settings, read once and shared by every card that shows them. */
export function useWhatsAppSettings() {
  return useQuery({
    queryKey: whatsAppSettingsQueryKey,
    queryFn: ({ signal }) => fetchWhatsAppSettings(signal),
  });
}

/**
 * Saves a change. What the server kept is shared with every card at once, and the message
 * previews are read again, as the sender and the language are in every one of them.
 */
export function useSaveWhatsAppSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateWhatsAppSettings,
    onSuccess: (next) => {
      queryClient.setQueryData(whatsAppSettingsQueryKey, next);
      void queryClient.invalidateQueries({ queryKey: messagePreviewQueryKey() });
    },
  });
}
