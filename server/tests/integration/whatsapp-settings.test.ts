import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { getSettings, previewMessages, updateSettings } from '../../src/modules/whatsapp/settings.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * What WhatsApp does on its own, and how: the three automatic switches, the language the
 * messages are written in, who signs them, and the preview that shows them filled in.
 */
suite('WhatsApp settings', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let senderCookies: string[];

  const owner = { name: 'Owner' };
  const now = new Date('2026-10-14T07:00:00Z');
  const later = new Date('2026-10-14T12:00:00Z');

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppSettings.deleteMany({});
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    const role = await prisma.role.create({
      data: { slug: 'sender-only', name: 'sender-only', permissions: { create: [{ permission: PERMISSIONS.WHATSAPP_SEND }] } },
    });
    senderCookies = await signIn(app, await createTestUser({ roleId: role.id }));
  });

  const put = (body: object, cookies = adminCookies) => request(app).put('/api/whatsapp/settings').set('Cookie', cookies).send(body);
  const preview = (language: string, cookies = adminCookies) =>
    request(app).get('/api/whatsapp/settings/preview').query({ language }).set('Cookie', cookies);

  describe('the settings', () => {
    it('start Roman Urdu, with no sender, the thank-you off and pictures on', async () => {
      expect(await getSettings()).toEqual({
        autoSendInvoices: false,
        autoSendInvoicesSince: null,
        remindersEnabled: false,
        remindersSince: null,
        autoSendThankYou: false,
        autoSendThankYouSince: null,
        messageLanguage: 'ROMAN_URDU',
        senderName: null,
        sendPictures: true,
      });
    });

    it('switch pictures off and on again from the app, leaving everything else as it was', async () => {
      await put({ messageLanguage: 'URDU' }).expect(200);

      const off = await put({ sendPictures: false }).expect(200);
      expect(off.body.data).toMatchObject({ sendPictures: false, messageLanguage: 'URDU' });
      expect((await prisma.whatsAppSettings.findUniqueOrThrow({ where: { id: 1 } })).sendPictures).toBe(false);

      const on = await put({ sendPictures: true }).expect(200);
      expect(on.body.data).toMatchObject({ sendPictures: true, messageLanguage: 'URDU' });
    });

    it('keep pictures on for a shop that saves something else first', async () => {
      await put({ senderName: 'Naimat' }).expect(200);

      expect((await getSettings()).sendPictures).toBe(true);
    });

    it('start the thank-you clock when switched on and clear it when off; saving on again keeps it', async () => {
      const on = await updateSettings({ autoSendThankYou: true }, owner, now);
      expect(on).toMatchObject({ autoSendThankYou: true, autoSendThankYouSince: now.toISOString() });

      const again = await updateSettings({ autoSendThankYou: true }, owner, later);
      expect(again.autoSendThankYouSince).toBe(now.toISOString());

      const off = await updateSettings({ autoSendThankYou: false }, owner, later);
      expect(off).toMatchObject({ autoSendThankYou: false, autoSendThankYouSince: null });
    });

    it('start the reminders clock when switched on; off clears it, and saving on again keeps it', async () => {
      const on = await updateSettings({ remindersEnabled: true }, owner, now);
      expect(on).toMatchObject({ remindersEnabled: true, remindersSince: now.toISOString() });

      const again = await updateSettings({ remindersEnabled: true }, owner, later);
      expect(again.remindersSince).toBe(now.toISOString());

      const off = await updateSettings({ remindersEnabled: false }, owner, later);
      expect(off).toMatchObject({ remindersEnabled: false, remindersSince: null });
    });

    it('keep each switch and its clock apart', async () => {
      await updateSettings({ autoSendInvoices: true }, owner, now);
      await updateSettings({ remindersEnabled: true }, owner, later);
      await updateSettings({ autoSendThankYou: true }, owner, later);
      await updateSettings({ autoSendThankYou: false }, owner, later);

      expect(await getSettings()).toMatchObject({
        autoSendInvoices: true,
        autoSendInvoicesSince: now.toISOString(),
        remindersEnabled: true,
        remindersSince: later.toISOString(),
        autoSendThankYou: false,
        autoSendThankYouSince: null,
      });
    });

    it('save the language and sender; a blank sender is stored as null', async () => {
      const saved = await put({ messageLanguage: 'URDU', senderName: '  Naimat  ' }).expect(200);
      expect(saved.body.data).toMatchObject({ messageLanguage: 'URDU', senderName: 'Naimat' });
      expect((await prisma.whatsAppSettings.findUniqueOrThrow({ where: { id: 1 } })).senderName).toBe('Naimat');

      const cleared = await put({ senderName: '   ' }).expect(200);
      expect(cleared.body.data).toMatchObject({ messageLanguage: 'URDU', senderName: null });
      expect((await prisma.whatsAppSettings.findUniqueOrThrow({ where: { id: 1 } })).senderName).toBeNull();
    });

    it('accept a sender of 40 characters and refuse 41', async () => {
      await put({ senderName: 'a'.repeat(40) }).expect(200);

      const refused = await put({ senderName: 'a'.repeat(41) }).expect(422);
      expect(refused.body.error.details.fieldErrors.senderName).toEqual(['Keep the name under 40 characters.']);
      expect((await getSettings()).senderName).toBe('a'.repeat(40));
    });

    it('refuse a language that is not offered, and a switch that is not true or false', async () => {
      await put({ messageLanguage: 'ENGLISH' }).expect(422);
      await put({ autoSendThankYou: 'yes' }).expect(422);
      await put({ remindersEnabled: 'yes' }).expect(422);
      await put({ sendPictures: 'off' }).expect(422);
    });

    it('no longer report or accept the old schedule fields', async () => {
      const read = await request(app).get('/api/whatsapp/settings').set('Cookie', adminCookies).expect(200);
      for (const field of ['reminderFrequency', 'reminderWeekday', 'reminderMonthDay']) {
        expect(read.body.data).not.toHaveProperty(field);
      }

      const refused = await put({ reminderFrequency: 'DAILY' }).expect(422);
      expect(refused.body.error.details.fieldErrors._).toEqual(['No changes were supplied.']);
      await put({ reminderWeekday: 2, reminderMonthDay: 5 }).expect(422);
    });

    it('stay the manager’s alone', async () => {
      await put({ autoSendThankYou: true }, staffCookies).expect(403);
      await put({ autoSendThankYou: true }, senderCookies).expect(403);
      await put({ sendPictures: false }, senderCookies).expect(403);
      await request(app).get('/api/whatsapp/settings').set('Cookie', senderCookies).expect(403);
    });
  });

  describe('the preview', () => {
    const GROUPS = ['reminder1', 'reminder2', 'reminderShort', 'thanks', 'thanksClear', 'invoice', 'invoicePaid'];

    it('shows every group in the chosen language with the real shop name', async () => {
      const roman = await preview('ROMAN_URDU').expect(200);
      expect(roman.body.data.map((item: { group: string }) => item.group)).toEqual(GROUPS);
      expect(roman.body.data.map((item: { label: string }) => item.label)).toEqual([
        'Reminder 1',
        'Reminder 2',
        'Short reminder (3 to 6)',
        'Thank-you',
        'Thank-you (account clear)',
        'New invoice',
        'New invoice (paid in full)',
      ]);
      for (const item of roman.body.data as { text: string }[]) {
        // The preview is what a customer gets, and the shop's wording names no customer.
        expect(item.text).not.toContain('Ahmed bhai');
        expect(item.text).toMatch(/— Naimat Traders$/);
        expect(item.text).toContain('Rs ');
        expect(item.text).not.toContain('روپے');
      }

      const urdu = await preview('URDU').expect(200);
      expect(urdu.body.data).toHaveLength(GROUPS.length);
      for (const item of urdu.body.data as { text: string }[]) {
        expect(item.text).toContain('روپے');
        expect(item.text).toMatch(/— Naimat Traders$/);
      }
    });

    it('signs with the saved sender, and uses the example figures', async () => {
      await updateSettings({ senderName: 'Naimat' }, owner);

      const { body } = await preview('ROMAN_URDU').expect(200);
      const byGroup = Object.fromEntries((body.data as { group: string; text: string }[]).map((item) => [item.group, item.text]));

      expect(byGroup.reminder1).toMatch(/— Naimat, Naimat Traders$/);
      expect(byGroup.reminder1).toContain('Rs 12,500');
      expect(byGroup.reminder2).toContain('Imran');
      expect(byGroup.thanks).toMatch(/\n— Naimat$/);
      expect(byGroup.thanks).toContain('Rs 4,500');
      expect(byGroup.thanksClear).toMatch(/\n— Naimat$/);
      expect(byGroup.invoice).toContain('Rs 18,000');
      expect(byGroup.invoice).toContain('Rs 5,000');
      expect(byGroup.invoice).toContain('Rs 25,500');
      expect(byGroup.invoicePaid).toContain('Rs 18,000');
      expect(byGroup.invoicePaid).toMatch(/— Naimat, Naimat Traders$/);
    });

    it('names a due date of today plus the agreed days, in the shop’s time zone', async () => {
      const today = new Date('2026-10-14T20:00:00Z'); // already the 15th in Karachi
      const week = await previewMessages('ROMAN_URDU', today);
      expect(week.find((item) => item.group === 'reminder1')?.text).toContain('22 October');

      await prisma.recoverySettings.upsert({ where: { id: 1 }, create: { id: 1, agreedDays: 20 }, update: { agreedDays: 20 } });
      const twenty = await previewMessages('URDU', today);
      expect(twenty.find((item) => item.group === 'reminder1')?.text).toContain('4 نومبر');
    });

    it('refuses a language that is not offered', async () => {
      await preview('ENGLISH').expect(422);
      await request(app).get('/api/whatsapp/settings/preview').set('Cookie', adminCookies).expect(422);
    });

    it('refuses the preview without whatsapp.manage', async () => {
      await preview('URDU', staffCookies).expect(403);
      await preview('URDU', senderCookies).expect(403);
      await request(app).get('/api/whatsapp/settings/preview').query({ language: 'URDU' }).expect(401);
    });
  });
});
