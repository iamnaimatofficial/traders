import { SendOnWhatsAppDialog } from './send-on-whatsapp-dialog';
import { sendReminderOnWhatsApp } from './whatsapp.api';

export interface BalanceReminderDialogProps {
  open: boolean;
  onClose: () => void;
  customerId: string;
  customerName: string;
  /** The number on file. With none, the dialog asks for one. */
  phone: string | null;
}

/**
 * One customer's balance reminder on WhatsApp: what they owe today, in the
 * system's own wording, to the number on file unless it is changed for this send.
 *
 * Opened from the customer's ledger and from their row in Customer credits. One
 * component, so the two places say the same thing and make the same request.
 */
export function BalanceReminderDialog({ open, onClose, customerId, customerName, phone }: BalanceReminderDialogProps) {
  return (
    <SendOnWhatsAppDialog
      open={open}
      onClose={onClose}
      title="Send a balance reminder"
      description="A short message with what this customer owes today."
      recipientName={customerName}
      defaultPhone={phone}
      confirmLabel="Send reminder"
      send={(values) => sendReminderOnWhatsApp(customerId, { phone: values.phone || undefined })}
    />
  );
}
