import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { toast } from '@/lib/toast';
import { customerQueriesExceptPicker } from '@/features/invoices/customer-options';
import type { RecoveryBrief } from '@/features/payments/payments.api';

export interface ReminderState {
  remindersPaused: boolean;
  remindersResumedAt: string | null;
}

export const pauseReminders = (customerId: string) =>
  apiRequest<ReminderState>(`/customers/${customerId}/reminders/pause`, { method: 'POST' });

export const resumeReminders = (customerId: string) =>
  apiRequest<ReminderState>(`/customers/${customerId}/reminders/resume`, { method: 'POST' });

/**
 * What the Pause/Resume control offers for a customer, or null when there is nothing to offer.
 *
 * Resume is for a customer who is paused, and for one who needs a visit: resuming starts
 * one more round of reminders. Pause is for an owing customer the ladder is still working
 * on, including one not yet due.
 */
export function reminderAction(recovery: RecoveryBrief | null | undefined): 'pause' | 'resume' | null {
  if (!recovery) return null;
  if (recovery.paused || recovery.status === 'NEEDS_VISIT') return 'resume';
  if (recovery.status === 'LATE' || recovery.status === 'WARNING' || recovery.status === 'NOT_DUE') return 'pause';
  return null;
}

/**
 * Pause or resume a customer's recovery reminders.
 *
 * Both refresh the credits lists and ledgers (`['credits']`) and the customer lists
 * (`['customers']`, all but the sale screen's picker), since the badge and the
 * buttons read from them.
 */
export function usePauseReminders() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ customerId, action }: { customerId: string; action: 'pause' | 'resume' }) =>
      action === 'pause' ? pauseReminders(customerId) : resumeReminders(customerId),
    onSuccess: async (_state, { action }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        queryClient.invalidateQueries(customerQueriesExceptPicker),
      ]);
      toast({ tone: 'success', title: action === 'pause' ? 'Reminders paused' : 'Reminders resumed' });
    },
    onError: (error, { action }) =>
      toast({
        tone: 'danger',
        title: action === 'pause' ? 'Reminders were not paused' : 'Reminders were not resumed',
        description: error.message,
      }),
  });

  return {
    pause: (customerId: string) => mutation.mutate({ customerId, action: 'pause' }),
    resume: (customerId: string) => mutation.mutate({ customerId, action: 'resume' }),
    isPending: mutation.isPending,
  };
}
