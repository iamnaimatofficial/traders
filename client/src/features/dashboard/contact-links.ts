/**
 * Links that reach a customer from the dashboard: a call, and a WhatsApp chat.
 * Both take the phone number as it was typed on the customer's record.
 */

/** A `tel:` link for a phone number, with spaces and dashes taken out. Null without a number. */
export function telHref(phone: string | null | undefined): string | null {
  const dialable = (phone ?? '').replace(/[^\d+]/g, '');
  return /\d/.test(dialable) ? `tel:${dialable}` : null;
}

/**
 * A WhatsApp chat link for a Pakistani number, in the international form
 * WhatsApp needs. `0300 1234567`, `+92 300 1234567`, `0092 300 1234567` and
 * `923001234567` all open `https://wa.me/923001234567`. Null without a number.
 */
export function whatsappHref(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (!digits) return null;

  let international: string;
  if (digits.startsWith('0092')) international = digits.slice(2);
  else if (digits.startsWith('92')) international = digits;
  else if (digits.startsWith('0')) international = `92${digits.slice(1)}`;
  else international = `92${digits}`;

  return `https://wa.me/${international}`;
}
