import { prisma } from '../../config/prisma.js';
import { loadBusiness } from '../documents/invoice-document.service.js';
import { getSettings } from './settings.js';
import type { TemplateGroup, Voice } from './templates.js';

/**
 * Who the shop's messages speak as, and how many of a kind a customer has had.
 *
 * The voice is the shop's name and currency from the business record, and the language
 * and signature chosen in Settings → WhatsApp. Read at the moment of sending, so a change
 * applies to everything still waiting.
 */
export async function voiceFor(): Promise<Voice> {
  const [business, settings] = await Promise.all([loadBusiness(), getSettings()]);
  return { language: settings.messageLanguage, sender: settings.senderName, shop: business.name, currency: business.currency };
}

/** Messages of this wording group already sent to the customer: picks the next version, so no text repeats back to back. */
export function sentBefore(customerId: string, group: TemplateGroup): Promise<number> {
  return prisma.whatsAppMessage.count({ where: { customerId, templateGroup: group, status: 'SENT' } });
}
