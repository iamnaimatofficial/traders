import type { Express } from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { localDateKey, localTimeKey } from '../../src/utils/date-range.js';
import { refreshRecoveryCache } from '../../src/modules/recovery/status-cache.js';
import { getRecoveryStatuses } from '../../src/modules/recovery/status.store.js';
import { LadderSweeper, prismaLadderStore } from '../../src/modules/whatsapp/ladder.js';
import type { Message } from '../../src/modules/whatsapp/outbox.js';
import type { PictureSpec, ReminderPicture, ThanksPicture } from '../../src/modules/whatsapp/pictures/picture.js';
import { setPictureDrawer } from '../../src/modules/whatsapp/pictures/pictures.js';
import { renderOutgoing } from '../../src/modules/whatsapp/render.js';
import type { Outgoing } from '../../src/modules/whatsapp/render.js';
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
import { createCustomerTypeRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Thank-yous and reminders as pictures, against a real database.
 *
 * No browser is started: the drawer is a stand-in that keeps what it was asked to draw
 * and hands back a few bytes. What is checked is that the message goes as a picture
 * with its wording as the caption, that the picture is given the same figures as the
 * wording plus the shop's real logo, and that the message still goes, as text, when
 * the picture cannot be drawn.
 */
suite('WhatsApp pictures', () => {
  let app: Express;
  let adminId: string;
  let staffCookies: string[];
  let typeId: string;

  const PICTURE = Buffer.from('a picture');
  let drawn: PictureSpec[] = [];
  let failing = false;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(async () => {
    setPictureDrawer(null);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppMessage.deleteMany({});
    await prisma.whatsAppSettings.deleteMany({});
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;

    drawn = [];
    failing = false;
    setPictureDrawer(async (picture) => {
      if (failing) throw new Error('The browser crashed.');
      drawn.push(picture);
      return PICTURE;
    });
  });

  const settings = (data: { messageLanguage?: 'ROMAN_URDU' | 'URDU'; senderName?: string | null; sendPictures?: boolean } = {}) =>
    prisma.whatsAppSettings.upsert({
      where: { id: 1 },
      create: { id: 1, senderName: 'Naimat', ...data },
      update: { senderName: 'Naimat', ...data },
    });

  const newCustomer = (name: string, extra: { addressAs?: string; areaId?: string } = {}) =>
    prisma.customer.create({
      data: { code: customerCodeFixture(), name, typeId, phone: '0300-1234567', addressAs: extra.addressAs ?? null, areaId: extra.areaId ?? null },
    });

  const entry = (customerId: string, type: 'INVOICE' | 'PAYMENT', amount: string, createdAt = new Date()) =>
    prisma.customerTransaction.create({ data: { customerId, type, amount, createdById: adminId, createdAt } });

  /** A payment on its own, recorded as the Payments screen does. Returns the payment's id. */
  const pay = async (customerId: string, amount: string): Promise<string> => {
    const response = await request(app)
      .post('/api/payments')
      .set('Cookie', staffCookies)
      .send({ partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash' })
      .expect(201);
    return response.body.data.payment.id as string;
  };

  const thanksRow = (customerId: string, paymentId: string): Promise<Message> =>
    prisma.whatsAppMessage.create({ data: { kind: 'THANKS', toPhone: '0300-1234567', customerId, paymentId } });

  const reminderRow = (customerId: string, withStatement = false): Promise<Message> =>
    prisma.whatsAppMessage.create({ data: { kind: 'REMINDER', toPhone: '0300-1234567', customerId, withStatement } });

  /** A booker on the customer's route, so there is somebody to name. */
  const routeWithBooker = async (name: string) => {
    const area = await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } });
    const booker = await createTestUser({ role: 'staff' });
    await prisma.user.update({ where: { id: booker.id }, data: { name } });
    await prisma.userRoute.create({ data: { userId: booker.id, areaId: area.id } });
    return area;
  };

  const asImage = (out: Outgoing) => {
    if (out.type !== 'image') throw new Error(`Expected a picture, got ${JSON.stringify(out)}`);
    return out;
  };

  describe('thank-yous', () => {
    it('go as the receipt picture, captioned with the thank-you wording, with the same figures and the shop’s own logo', async () => {
      await settings();
      const ali = await newCustomer('Ali Traders', { addressAs: 'Ali bhai' });
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const paymentId = await pay(ali.id, '100');

      const out = asImage(await renderOutgoing(await thanksRow(ali.id, paymentId)));

      expect(out.buffer).toBe(PICTURE);
      expect(out.templateGroup).toBe('thanks');
      expect(out.caption).toContain('Rs 100');
      expect(out.caption).toContain('Rs 200');

      const picture = drawn[0] as ThanksPicture;
      expect(drawn).toHaveLength(1);
      expect(picture).toMatchObject({
        kind: 'thanks',
        language: 'en',
        customer: 'Ali bhai',
        amount: '100',
        balance: '200',
        before: '300',
        method: 'Cash',
        paidOn: localDateKey(new Date(), picture.business.timezone),
        // Nobody was named as having collected it: money paid at the shop.
        receivedBy: null,
      });
      // The logo from the system itself: the uploaded one, or the one the API ships with.
      expect(picture.business.name).toBe('Naimat Traders');
      expect(picture.business.logo).toMatch(/^data:image\/png;base64,/);
      // A picture is forwarded and kept: it carries no phone number or address of the shop's.
      expect(Object.keys(picture.business).sort()).toEqual(['currency', 'logo', 'name', 'timezone']);
    });

    it('name the booker who collected the payment, and the time it was made', async () => {
      await settings();
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const imran = await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' });
      const response = await request(app)
        .post('/api/payments')
        .set('Cookie', staffCookies)
        .send({ partyType: 'CUSTOMER', customerId: ali.id, amount: '100', paymentMethod: 'Cash', receivedById: imran.id })
        .expect(201);
      const paymentId = response.body.data.payment.id as string;

      asImage(await renderOutgoing(await thanksRow(ali.id, paymentId)));

      const { date } = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { date: true } });
      const picture = drawn[0] as ThanksPicture;
      expect(picture.receivedBy).toBe('Imran Yousaf');
      expect(picture.paidAt).toBe(localTimeKey(date, picture.business.timezone));
    });

    it('leave out "before this payment" once anything else has touched the account, so the sums always add up', async () => {
      await settings();
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const first = await pay(ali.id, '100');
      await pay(ali.id, '50');

      asImage(await renderOutgoing(await thanksRow(ali.id, first)));

      expect(drawn[0]).toMatchObject({ amount: '100', balance: '150', before: null });
    });

    it('show the account-clear picture when nothing is left, in Urdu when the messages are in Urdu', async () => {
      await settings({ messageLanguage: 'URDU' });
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const paymentId = await pay(ali.id, '300');

      const out = asImage(await renderOutgoing(await thanksRow(ali.id, paymentId)));

      expect(out.templateGroup).toBe('thanksClear');
      expect(drawn[0]).toMatchObject({ kind: 'thanks', language: 'ur', amount: '300', balance: '0', before: '300' });
    });

    it('still go, as the wording alone, when the picture cannot be drawn', async () => {
      await settings();
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const paymentId = await pay(ali.id, '100');
      const row = await thanksRow(ali.id, paymentId);

      const asPicture = asImage(await renderOutgoing(row));
      failing = true;
      const asText = await renderOutgoing(row);

      expect(asText).toEqual({ type: 'text', text: asPicture.caption, templateGroup: 'thanks' });
    });

    it('go as the wording alone once the shop switches pictures off in Settings, and as pictures again when it switches them back', async () => {
      await settings({ sendPictures: false });
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '300', new Date(Date.now() - 60_000));
      const paymentId = await pay(ali.id, '100');
      const row = await thanksRow(ali.id, paymentId);

      const off = await renderOutgoing(row);
      expect(off).toMatchObject({ type: 'text', templateGroup: 'thanks' });
      // Nothing is drawn, or even gathered, for a picture that is not wanted.
      expect(drawn).toHaveLength(0);

      // Read at the moment of sending, so a message already waiting follows the switch.
      await settings({ sendPictures: true });
      expect((await renderOutgoing(row)).type).toBe('image');
    });
  });

  describe('the preview in Settings → WhatsApp', () => {
    let adminCookies: string[];
    beforeEach(async () => {
      adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    });

    const preview = (picture: string, language: string, cookies = adminCookies) =>
      request(app).get(`/api/whatsapp/settings/pictures/${picture}`).query({ language, encoding: 'base64' }).set('Cookie', cookies);

    it('draws each picture for the example customer, with the shop’s logo, in the language asked for', async () => {
      const response = await preview('thanks', 'URDU').expect(200);

      expect(response.body.data).toEqual({
        filename: 'whatsapp-thanks-urdu.jpg',
        contentType: 'image/jpeg',
        data: PICTURE.toString('base64'),
      });
      expect(drawn[0]).toMatchObject({
        kind: 'thanks',
        language: 'ur',
        customer: 'Ahmed bhai',
        amount: '12500',
        balance: '4500',
        before: '17000',
        business: { name: 'Naimat Traders' },
      });
      expect(drawn[0]?.business.logo).toMatch(/^data:image\/png;base64,/);
    });

    it('draws the account-clear and reminder pictures with the same example figures as the messages', async () => {
      await preview('clear', 'ROMAN_URDU').expect(200);
      await preview('reminder', 'ROMAN_URDU').expect(200);

      expect(drawn[0]).toMatchObject({ kind: 'thanks', language: 'en', amount: '12500', balance: '0', before: '12500' });
      const reminder = drawn[1] as ReminderPicture;
      expect(reminder).toMatchObject({ kind: 'reminder', amount: '12500', booker: 'Imran' });
      expect(reminder.due?.daysLate).toBe(10);
    });

    it('says why, as a conflict, when this server cannot draw pictures', async () => {
      setPictureDrawer(null);

      const response = await preview('thanks', 'URDU').expect(409);

      expect(response.body.error.message).toBe('Pictures cannot be drawn on this server.');
    });

    it('still draws the preview while the shop has pictures switched off, so it can see what switching on means', async () => {
      await settings({ sendPictures: false });

      await preview('reminder', 'ROMAN_URDU').expect(200);

      expect(drawn[0]).toMatchObject({ kind: 'reminder' });
    });

    it('refuses a picture that does not exist, and anyone without whatsapp.manage', async () => {
      await preview('invoice', 'URDU').expect(422);
      await preview('thanks', 'ENGLISH').expect(422);
      await preview('thanks', 'URDU', staffCookies).expect(403);
      await request(app).get('/api/whatsapp/settings/pictures/thanks').query({ language: 'URDU' }).expect(401);
      expect(drawn).toHaveLength(0);
    });
  });

  describe('reminders', () => {
    /** 10:00 in Karachi on 1 Oct 2026, and on 9 Oct: day 8, when reminder 1 is due. */
    const INVOICED = new Date('2026-10-01T05:00:00Z');
    const DAY8 = new Date('2026-10-09T05:00:00Z');

    it('a reminder from the shop goes as the reminder picture of the whole balance, naming the booker on the route', async () => {
      await settings();
      const area = await routeWithBooker('Imran Yousaf');
      const ali = await newCustomer('Ali Traders', { areaId: area.id });
      await entry(ali.id, 'INVOICE', '1000', INVOICED);

      const out = asImage(await renderOutgoing(await reminderRow(ali.id), DAY8));

      expect(out.templateGroup).toBe('reminderShort');
      expect(drawn[0]).toMatchObject({
        kind: 'reminder',
        language: 'en',
        customer: 'Ali Traders',
        today: '2026-10-09',
        amount: '1000.00',
        // The whole balance need not all be late, so this one carries no "open since".
        due: null,
        booker: 'Imran Yousaf',
      });
    });

    it('a reminder with the account statement still goes as the statement, with no picture', async () => {
      await settings();
      const ali = await newCustomer('Ali Traders');
      await entry(ali.id, 'INVOICE', '1000', INVOICED);

      const out = await renderOutgoing(await reminderRow(ali.id, true), DAY8);

      expect(out.type).toBe('document');
      expect(drawn).toHaveLength(0);
    });

    it('a ladder reminder shows the overdue amount, since when it is late, and who will call, even where the wording names nobody', async () => {
      await settings();
      await prisma.whatsAppSettings.update({ where: { id: 1 }, data: { remindersEnabled: true, remindersSince: new Date('2026-09-01T05:00:00Z') } });
      const area = await routeWithBooker('Imran Yousaf');
      const ali = await newCustomer('Ali Traders', { areaId: area.id });
      await entry(ali.id, 'INVOICE', '1000', INVOICED);

      await refreshRecoveryCache(DAY8);
      await new LadderSweeper({
        store: prismaLadderStore,
        connection: { isConnected: () => true },
        logger: pino({ level: 'silent' }) as never,
        now: () => DAY8,
      }).sweep();
      const row = await prisma.whatsAppMessage.findFirstOrThrow({ where: { customerId: ali.id, reminderStep: { not: null } } });
      const status = (await getRecoveryStatuses({ customerIds: [ali.id], now: DAY8 })).get(ali.id);

      const out = asImage(await renderOutgoing(row, DAY8));

      expect(out.templateGroup).toBe('reminder1');
      expect(out.caption).not.toContain('Imran');
      const picture = drawn[0] as ReminderPicture;
      expect(picture).toMatchObject({ kind: 'reminder', amount: status?.overdueAmount, booker: 'Imran Yousaf', today: '2026-10-09' });
      expect(picture.due).toEqual({ date: status?.dueDate, daysLate: status?.daysLate });
      expect(picture.due?.daysLate).toBeGreaterThan(0);
    });
  });
});
