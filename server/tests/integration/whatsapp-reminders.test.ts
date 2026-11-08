import type { Express } from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { InvoiceSweeper, prismaSweepStore } from '../../src/modules/whatsapp/auto-invoices.js';
import { prismaOutbox } from '../../src/modules/whatsapp/outbox.js';
import { renderOutgoing } from '../../src/modules/whatsapp/render.js';
import { REMINDER_PRIORITY, ReminderScheduler, prismaReminderStore } from '../../src/modules/whatsapp/reminders.js';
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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const MINUTE = 60_000;
/** 10:00 shop time on Wed 14 Oct 2026 — inside the sending hours. */
const MORNING = new Date('2026-10-14T05:00:00Z');
const SINCE = '2026-09-01T05:00:00.000Z';

suite('WhatsApp balance reminders', () => {
  let app: Express;
  let adminId: string;
  let adminCookies: string[];
  let staffCookies: string[];
  let typeId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppMessage.deleteMany({});
    await prisma.whatsAppSettings.deleteMany({});
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
  });

  /** A customer, owing `owes` (a positive ledger entry), unless it is zero. */
  const customer = async (
    name: string,
    owes: string,
    extra: { phone?: string | null; active?: boolean; whatsappOptOut?: boolean } = {},
  ) => {
    const created = await prisma.customer.create({
      data: {
        code: customerCodeFixture(),
        name,
        typeId,
        phone: extra.phone === undefined ? '0300-1234567' : extra.phone,
        active: extra.active ?? true,
        whatsappOptOut: extra.whatsappOptOut ?? false,
      },
    });
    if (Number(owes) !== 0) {
      await prisma.customerTransaction.create({
        data: { customerId: created.id, type: 'INVOICE', amount: owes, createdById: adminId },
      });
    }
    return created;
  };

  const turnOn = (overrides: Record<string, unknown> = {}) =>
    prisma.whatsAppSettings.upsert({
      where: { id: 1 },
      create: { id: 1, remindersEnabled: true, reminderFrequency: 'DAILY', remindersSince: new Date(SINCE), ...overrides },
      update: { remindersEnabled: true, reminderFrequency: 'DAILY', remindersSince: new Date(SINCE), ...overrides },
    });

  const schedulerAt = (now: Date, connected = true) =>
    new ReminderScheduler({
      store: prismaReminderStore,
      connection: { isConnected: () => connected },
      logger: pino({ level: 'silent' }) as never,
      now: () => now,
    });

  const rows = () => prisma.whatsAppMessage.findMany({ orderBy: { createdAt: 'asc' } });

  describe('who is reminded', () => {
    it('only customers who owe money', async () => {
      await customer('Owes', '500');
      await customer('Settled', '0');
      const advance = await customer('Advance', '0');
      await prisma.customerTransaction.create({ data: { customerId: advance.id, type: 'PAYMENT', amount: '-300', createdById: adminId } });
      const netZero = await customer('Net zero', '400');
      await prisma.customerTransaction.create({ data: { customerId: netZero.id, type: 'PAYMENT', amount: '-400', createdById: adminId } });

      const debtors = await prismaReminderStore.debtors('D2026-10-14', 100);

      expect(debtors.map((item) => item.name)).toEqual(['Owes']);
    });

    it('not inactive customers, ones with no number, or ones marked "don’t message"', async () => {
      await customer('Included', '500');
      await customer('Inactive', '500', { active: false });
      await customer('No phone', '500', { phone: null });
      await customer('Blank phone', '500', { phone: '   ' });
      await customer('Opted out', '500', { whatsappOptOut: true });

      const debtors = await prismaReminderStore.debtors('D2026-10-14', 100);

      expect(debtors.map((item) => item.name)).toEqual(['Included']);
    });

    it('the biggest balance first, so a daily cap runs out on the small ones', async () => {
      await customer('Small', '100');
      await customer('Large', '9000');
      await customer('Medium', '2500');

      const debtors = await prismaReminderStore.debtors('D2026-10-14', 100);

      expect(debtors.map((item) => item.name)).toEqual(['Large', 'Medium', 'Small']);
    });

    it('counts the balance across every ledger entry, not any one of them', async () => {
      const split = await customer('Split', '1000');
      await prisma.customerTransaction.create({ data: { customerId: split.id, type: 'INVOICE', amount: '500', createdById: adminId } });
      await prisma.customerTransaction.create({ data: { customerId: split.id, type: 'PAYMENT', amount: '-1400', createdById: adminId } });

      expect((await prismaReminderStore.debtors('D2026-10-14', 100)).map((item) => item.name)).toEqual(['Split']);
    });

    it('takes a bounded batch', async () => {
      for (let i = 0; i < 5; i += 1) await customer(`C${i}`, String(100 + i));

      expect(await prismaReminderStore.debtors('D2026-10-14', 3)).toHaveLength(3);
    });
  });

  describe('sweeping', () => {
    it('queues one low-priority, automatic reminder per customer who owes, set to expire at the end of the day', async () => {
      const ali = await customer('Ali', '500');
      await customer('Bilal', '300');
      await turnOn();

      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 2, skipped: 0 });

      const stored = await rows();
      expect(stored).toHaveLength(2);
      const forAli = stored.find((row) => row.customerId === ali.id)!;
      expect(forAli).toMatchObject({
        kind: 'REMINDER',
        status: 'QUEUED',
        automatic: true,
        priority: REMINDER_PRIORITY,
        withStatement: false,
        rangeFrom: null,
        dedupeKey: `reminder:${ali.id}:D2026-10-14`,
        createdByName: 'Automatic',
        toPhone: '0300-1234567',
      });
      expect(forAli.expiresAt).toEqual(new Date('2026-10-14T19:00:00Z'));
    });

    it('never reminds the same customer twice in a period, however often it sweeps', async () => {
      await customer('Ali', '500');
      await turnOn();
      const scheduler = schedulerAt(MORNING);

      await scheduler.sweep();
      expect(await scheduler.sweep()).toEqual({ queued: 0, skipped: 0 });
      await scheduler.sweep();

      expect(await rows()).toHaveLength(1);
    });

    it('does not remind again after a restart — the keys are in the database, not in memory', async () => {
      await customer('Ali', '500');
      await turnOn();
      await schedulerAt(MORNING).sweep();

      expect(await schedulerAt(new Date(MORNING.getTime() + 3 * 60 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await rows()).toHaveLength(1);
    });

    it('reminds again the next day, because that is a new period', async () => {
      await customer('Ali', '500');
      await turnOn();
      await schedulerAt(MORNING).sweep();

      await schedulerAt(new Date(MORNING.getTime() + 24 * 60 * MINUTE)).sweep();

      expect((await rows()).map((row) => row.dedupeKey?.split(':')[2])).toEqual(['D2026-10-14', 'D2026-10-15']);
    });

    it('catches up customers who became eligible later the same day', async () => {
      await customer('Ali', '500');
      await turnOn();
      await schedulerAt(MORNING).sweep();

      await customer('Late debtor', '700');
      expect(await schedulerAt(new Date(MORNING.getTime() + 2 * 60 * MINUTE)).sweep()).toEqual({ queued: 1, skipped: 0 });
    });

    it('attaches a statement of the last 90 days to a weekly reminder', async () => {
      const ali = await customer('Ali', '500');
      await turnOn({ reminderFrequency: 'WEEKLY', reminderWeekday: 3 }); // Wednesday

      await schedulerAt(MORNING).sweep();

      const [row] = await rows();
      expect(row).toMatchObject({
        customerId: ali.id,
        withStatement: true,
        rangeFrom: '2026-07-16',
        rangeTo: null,
        dedupeKey: `reminder:${ali.id}:W2026-10-12`,
      });
      expect(row?.expiresAt).toEqual(new Date('2026-10-17T19:00:00Z'));
    });

    it('does nothing when it is off, disconnected, outside the hours, or not the day', async () => {
      await customer('Ali', '500');

      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 0, skipped: 0 });

      await turnOn();
      expect(await schedulerAt(MORNING, false).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await schedulerAt(new Date('2026-10-14T17:00:00Z')).sweep()).toEqual({ queued: 0, skipped: 0 }); // 10pm
      await turnOn({ reminderFrequency: 'WEEKLY', reminderWeekday: 6 }); // Saturday; today is Wednesday
      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 0, skipped: 0 });

      expect(await rows()).toHaveLength(0);
    });

    it('does not remind a customer who has since been marked "don’t message"', async () => {
      const ali = await customer('Ali', '500');
      await turnOn();
      await prisma.customer.update({ where: { id: ali.id }, data: { whatsappOptOut: true } });

      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 0, skipped: 0 });
    });

    it('shows a bad number as skipped once, and does not repeat it every day', async () => {
      await customer('Landline', '500', { phone: '042 35123456' });
      await turnOn();

      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 0, skipped: 1 });
      const nextDay = new Date(MORNING.getTime() + 24 * 60 * MINUTE);
      expect(await schedulerAt(nextDay).sweep()).toEqual({ queued: 0, skipped: 0 });

      const stored = await rows();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ status: 'SKIPPED', automatic: true });
      expect(stored[0]?.reason).toMatch(/landline/i);
    });

    it('tries again once the number is corrected', async () => {
      const landline = await customer('Landline', '500', { phone: '042 35123456' });
      await turnOn();
      await schedulerAt(MORNING).sweep();

      await prisma.customer.update({ where: { id: landline.id }, data: { phone: '0300-7654321' } });

      expect(await schedulerAt(MORNING).sweep()).toEqual({ queued: 1, skipped: 0 });
    });
  });

  describe('the queue', () => {
    it('sends a person’s message, and a new invoice, ahead of a queue of scheduled reminders', async () => {
      for (let i = 0; i < 3; i += 1) await customer(`Debtor ${i}`, String(100 + i));
      await turnOn();
      await schedulerAt(MORNING).sweep();
      // Queued *after* the reminders, but a person is waiting on it.
      const typed = await prisma.whatsAppMessage.create({ data: { toPhone: '0300-1234567', body: 'urgent' } });

      const claimed = await prismaOutbox.claim(new Date());

      expect(claimed?.id).toBe(typed.id);
    });

    it('among reminders themselves, goes in the order they were queued', async () => {
      await customer('Big', '9000');
      await customer('Small', '10');
      await turnOn();
      await schedulerAt(MORNING).sweep();

      const first = await prismaOutbox.claim(new Date());

      expect(first?.recipientName).toBe('Big');
    });
  });

  describe('what is sent', () => {
    it('a daily reminder is text, with the balance and the shop', async () => {
      const ali = await customer('Ali', '500');
      await turnOn();
      await schedulerAt(MORNING).sweep();
      const [row] = await rows();

      const out = await renderOutgoing(row!);

      expect(out.type).toBe('text');
      if (out.type !== 'text') return;
      expect(out.text).toContain('Ali');
      expect(out.text).toContain('Naimat Traders');
      expect(out.text).toContain('PKR 500.00');
      expect(ali.id).toBe(row?.customerId);
    });

    it('a weekly reminder is one message: the statement PDF, captioned with the reminder', async () => {
      await customer('Ali', '500');
      await turnOn({ reminderFrequency: 'WEEKLY', reminderWeekday: 3 });
      await schedulerAt(MORNING).sweep();
      const [row] = await rows();

      const out = await renderOutgoing(row!);

      expect(out.type).toBe('document');
      if (out.type !== 'document') return;
      expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(out.fileName).toMatch(/\.pdf$/);
      expect(out.caption).toContain('Ali');
      expect(out.caption).toContain('PKR 500.00');
      expect(out.caption).toMatch(/statement is attached/i);
    });

    it('is dropped at the moment of sending if the customer has paid in the meantime', async () => {
      const ali = await customer('Ali', '500');
      await turnOn();
      await schedulerAt(MORNING).sweep();
      const [row] = await rows();
      await prisma.customerTransaction.create({ data: { customerId: ali.id, type: 'PAYMENT', amount: '-500', createdById: adminId } });

      expect(await renderOutgoing(row!)).toMatchObject({ type: 'skip', reason: 'The customer has no balance to remind about.' });
    });
  });

  describe('"don’t message" and automatic invoices', () => {
    it('keeps a customer out of automatic invoices too', async () => {
      const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
      const riceId = (await createProductRecord(categoryId, { name: 'Rice', sku: 'RICE' })).id;
      await request(app).post('/api/stock/movements').set('Cookie', adminCookies).send({ productId: riceId, movementType: 'OPENING', quantity: '100' }).expect(201);
      const optedOut = await customer('Opted out', '0', { whatsappOptOut: true });
      await prisma.whatsAppSettings.create({ data: { id: 1, autoSendInvoices: true, autoSendInvoicesSince: new Date(Date.now() - 10 * MINUTE) } });
      await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId: optedOut.id, items: [{ productId: riceId, quantity: '1', unitPrice: '100' }] })
        .expect(201);

      const sweeper = new InvoiceSweeper({
        store: prismaSweepStore,
        connection: { isConnected: () => true },
        logger: pino({ level: 'silent' }) as never,
        now: () => new Date(Date.now() + 5 * MINUTE),
      });

      expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await rows()).toHaveLength(0);
    });

    it('can be set on a customer through the customer API, and is reported back', async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'New Co', typeId, phone: '0300-1112223', openingBalance: '0', whatsappOptOut: true })
        .expect(201);
      expect(created.body.data.whatsappOptOut).toBe(true);

      const updated = await request(app)
        .patch(`/api/customers/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ whatsappOptOut: false })
        .expect(200);
      expect(updated.body.data.whatsappOptOut).toBe(false);
    });

    it('is off for every customer unless said otherwise', async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Plain Co', typeId, openingBalance: '0' })
        .expect(201);

      expect(created.body.data.whatsappOptOut).toBe(false);
    });
  });

  describe('the delivery log', () => {
    it('names a reminder with a statement as such', async () => {
      await customer('Ali', '500');
      await turnOn({ reminderFrequency: 'WEEKLY', reminderWeekday: 3 });
      await schedulerAt(MORNING).sweep();

      const list = await request(app).get('/api/whatsapp/messages').set('Cookie', adminCookies).expect(200);

      expect(list.body.data[0]).toMatchObject({ kind: 'REMINDER', summary: 'Balance reminder with statement', automatic: true });
    });
  });
});
