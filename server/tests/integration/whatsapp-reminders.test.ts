import type { Express } from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { refreshRecoveryCache } from '../../src/modules/recovery/status-cache.js';
import { InvoiceSweeper, prismaSweepStore } from '../../src/modules/whatsapp/auto-invoices.js';
import { BULK_PRIORITY } from '../../src/modules/whatsapp/bulk-reminders.js';
import { LadderSweeper, REMINDER_PRIORITY, prismaLadderStore } from '../../src/modules/whatsapp/ladder.js';
import { prismaOutbox } from '../../src/modules/whatsapp/outbox.js';
import type { Message } from '../../src/modules/whatsapp/outbox.js';
import { renderOutgoing } from '../../src/modules/whatsapp/render.js';
import { reminderMessage } from '../../src/modules/whatsapp/templates.js';
import type { Voice } from '../../src/modules/whatsapp/templates.js';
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

/**
 * The wording itself is pinned in tests/unit/whatsapp-templates.test.ts. Here the question is
 * whether the right step, amount, due date, booker, language and version reach it.
 */
const SIGNED: Voice = { language: 'ROMAN_URDU', sender: 'Naimat', shop: 'Naimat Traders', currency: 'PKR' };

/** A reminder in a version that names the amount and, when given, the due date, but no booker or days late. */
const reminderText = (step: number | null, amount: string, dueDate: string | null, voice = SIGNED, sentBefore = 0) =>
  reminderMessage(step, { amount, dueDate, daysLate: 0, booker: null }, voice, sentBefore).text;

/**
 * The reminder ladder against the database: what the sweeper queues, and what is
 * built from it at the moment of sending.
 *
 * Every clock is passed in, so nothing here depends on the day the suite runs.
 * Karachi is UTC+5, so 10:00 there is 05:00Z. Customers are invoiced at 10:00 on
 * 1 Oct 2026; with the default settings step 1 falls on 9 Oct (day 8) and step 2 on
 * 16 Oct (day 15).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const INVOICED = new Date('2026-10-01T05:00:00Z');
/** 10:00 on 8 Oct: day 7, not yet late. */
const DAY7 = new Date('2026-10-08T05:00:00Z');
/** 10:00 on 9 Oct: day 8, reminder 1. */
const DAY8 = new Date('2026-10-09T05:00:00Z');
/** 10:00 on 16 Oct: day 15, reminder 2. */
const DAY15 = new Date('2026-10-16T05:00:00Z');
const SINCE = new Date('2026-09-01T05:00:00Z');

suite('WhatsApp reminder ladder', () => {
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

  interface CustomerExtra {
    phone?: string | null;
    active?: boolean;
    whatsappOptOut?: boolean;
    remindersPaused?: boolean;
    addressAs?: string | null;
    areaId?: string | null;
  }

  /** A customer invoiced `owes` at 10:00 on 1 Oct, unless it is zero. */
  const customer = async (name: string, owes = '1000', extra: CustomerExtra = {}) => {
    const created = await prisma.customer.create({
      data: {
        code: customerCodeFixture(),
        name,
        typeId,
        phone: extra.phone === undefined ? '0300-1234567' : extra.phone,
        active: extra.active ?? true,
        whatsappOptOut: extra.whatsappOptOut ?? false,
        remindersPaused: extra.remindersPaused ?? false,
        addressAs: extra.addressAs ?? null,
        areaId: extra.areaId ?? null,
      },
    });
    if (Number(owes) !== 0) await entry(created.id, 'INVOICE', owes, INVOICED);
    return created;
  };

  const entry = (customerId: string, type: 'INVOICE' | 'PAYMENT', amount: string, createdAt: Date) =>
    prisma.customerTransaction.create({ data: { customerId, type, amount, createdById: adminId, createdAt } });

  const turnOn = (overrides: { messageLanguage?: 'ROMAN_URDU' | 'URDU'; senderName?: string | null } = {}) => {
    const data = { remindersEnabled: true, remindersSince: SINCE, senderName: 'Naimat', ...overrides };
    return prisma.whatsAppSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  };

  const sweeperAt = (now: Date, connected = true) =>
    new LadderSweeper({
      store: prismaLadderStore,
      connection: { isConnected: () => connected },
      logger: pino({ level: 'silent' }) as never,
      now: () => now,
    });

  /** What the running app does: the cache is fresh, then the sweeper runs. */
  const sweep = async (now: Date) => {
    await refreshRecoveryCache(now);
    return sweeperAt(now).sweep();
  };

  const rows = () => prisma.whatsAppMessage.findMany({ orderBy: [{ createdAt: 'asc' }, { priority: 'asc' }] });
  const ladderRow = async (customerId: string): Promise<Message> =>
    prisma.whatsAppMessage.findFirstOrThrow({ where: { customerId, reminderStep: { not: null } } });

  const textOf = async (message: Message, now: Date) => {
    const out = await renderOutgoing(message, now);
    if (out.type !== 'text') throw new Error(`Expected text, got ${JSON.stringify(out)}`);
    return out;
  };

  describe('queuing', () => {
    it('queues reminder 1 on day 8 and is idempotent across sweeps and restarts', async () => {
      const ali = await customer('Ali');
      await turnOn();

      expect(await sweep(DAY7)).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      const sweeper = sweeperAt(DAY8);
      await refreshRecoveryCache(DAY8);
      expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });

      const [row] = await rows();
      expect(row).toMatchObject({
        kind: 'REMINDER',
        status: 'QUEUED',
        automatic: true,
        priority: REMINDER_PRIORITY,
        reminderStep: 1,
        withStatement: false,
        customerId: ali.id,
        recipientName: 'Ali',
        toPhone: '0300-1234567',
        createdByName: 'Automatic',
        dedupeKey: `ladder:${ali.id}:2026-10-01:1`,
        createdAt: DAY8,
        nextAttemptAt: DAY8,
      });
      // The start of 12 Oct in Karachi: the step's date plus three days.
      expect(row?.expiresAt).toEqual(new Date('2026-10-11T19:00:00Z'));

      expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      // A restart: a new sweeper, later the same day and the next. The keys are in the database.
      expect(await sweep(new Date(DAY8.getTime() + 3 * HOUR))).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      expect(await sweep(new Date(DAY8.getTime() + 25 * HOUR))).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      expect(await rows()).toHaveLength(1);
    });

    it('counts a manual bulk reminder towards the 24-hour gap', async () => {
      const ali = await customer('Ali');
      const bilal = await customer('Bilal');
      await turnOn();
      const manual = { kind: 'REMINDER' as const, toPhone: '0300-1234567', priority: BULK_PRIORITY, createdAt: new Date(DAY8.getTime() - 2 * HOUR) };
      await prisma.whatsAppMessage.create({ data: { ...manual, customerId: ali.id } });
      // A withdrawn reminder never reached the customer, so it does not count.
      await prisma.whatsAppMessage.create({ data: { ...manual, customerId: bilal.id, status: 'CANCELLED' } });

      expect(await sweep(DAY8)).toEqual({ queued: 1, skipped: 0, waiting: 1 });
      expect((await rows()).filter((row) => row.reminderStep === 1).map((row) => row.customerId)).toEqual([bilal.id]);

      // A day later the gap has passed, and Ali's step 1 is still due.
      expect(await sweep(new Date(DAY8.getTime() + 23 * HOUR))).toEqual({ queued: 1, skipped: 0, waiting: 0 });
      expect(await ladderRow(ali.id)).toMatchObject({ reminderStep: 1, dedupeKey: `ladder:${ali.id}:2026-10-01:1` });
    });

    it('leaves out inactive, opted-out, paused and phoneless customers, and those not yet late', async () => {
      await customer('Included');
      await customer('Inactive', '1000', { active: false });
      await customer('Opted out', '1000', { whatsappOptOut: true });
      await customer('Paused', '1000', { remindersPaused: true });
      await customer('No phone', '1000', { phone: null });
      await customer('Blank phone', '1000', { phone: '   ' });
      const fresh = await customer('Fresh', '0');
      await entry(fresh.id, 'INVOICE', '1000', DAY7);
      await turnOn();

      expect(await sweep(DAY8)).toEqual({ queued: 1, skipped: 0, waiting: 0 });
      expect((await rows()).map((row) => row.recipientName)).toEqual(['Included']);
    });

    it('records a number that cannot be messaged once, and tries again once it is corrected', async () => {
      const landline = await customer('Landline', '1000', { phone: '042 35123456' });
      await turnOn();

      expect(await sweep(DAY8)).toEqual({ queued: 0, skipped: 1, waiting: 0 });
      expect(await sweep(new Date(DAY8.getTime() + HOUR))).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      const [skipped] = await rows();
      expect(skipped).toMatchObject({ status: 'SKIPPED', automatic: true, dedupeKey: `reminder-number:${landline.id}:042 35123456` });
      expect(skipped?.reason).toMatch(/landline/i);

      await prisma.customer.update({ where: { id: landline.id }, data: { phone: '0300-7654321' } });
      expect(await sweep(new Date(DAY8.getTime() + 2 * HOUR))).toEqual({ queued: 1, skipped: 0, waiting: 0 });
    });

    it('does nothing while switched off or disconnected', async () => {
      await customer('Ali');
      await refreshRecoveryCache(DAY8);

      expect(await sweeperAt(DAY8).sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      await turnOn();
      expect(await sweeperAt(DAY8, false).sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });
      expect(await rows()).toHaveLength(0);
    });
  });

  describe('what is sent', () => {
    it('renders reminder 1 in Roman Urdu with the overdue amount, the due date and the signature, and no name', async () => {
      const ali = await customer('Ali Traders', '12500', { addressAs: 'Ali bhai' });
      // Bought again yesterday: part of the balance, not yet overdue.
      await entry(ali.id, 'INVOICE', '3000', DAY7);
      await turnOn();
      await sweep(DAY8);

      const out = await textOf(await ladderRow(ali.id), DAY8);

      expect(out).toEqual({ type: 'text', templateGroup: 'reminder1', text: reminderText(1, '12500', '2026-10-08') });
    });

    it('uses the short wording for every step of a resumed round', async () => {
      // Invoiced 1 Oct: Needs a visit from 2 Nov (day 32), resumed on 5 Nov.
      const ali = await customer('Ali');
      await prisma.customer.update({ where: { id: ali.id }, data: { remindersResumedAt: new Date('2026-11-05T04:00:00Z') } });
      const RESUMED = new Date('2026-11-05T05:00:00Z');
      await turnOn();
      await sweep(RESUMED);

      const row = await ladderRow(ali.id);
      expect(row.reminderStep).toBe(1);
      expect(await textOf(row, RESUMED)).toEqual({ type: 'text', templateGroup: 'reminderShort', text: reminderText(3, '1000', null) });
    });

    it('renders reminder 2 with the booker of the latest invoice, else the area booker, else the no-booker line', async () => {
      const area = await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } });
      const person = async (name: string) => {
        const user = await createTestUser({ role: 'staff' });
        return prisma.user.update({ where: { id: user.id }, data: { name } });
      };
      const [older, latest, first, second] = [await person('Kashif'), await person('Bilal'), await person('Imran'), await person('Zahid')];
      await prisma.userRoute.create({ data: { userId: second.id, areaId: area.id, assignedAt: new Date('2026-06-01T00:00:00Z') } });
      await prisma.userRoute.create({ data: { userId: first.id, areaId: area.id, assignedAt: new Date('2026-05-01T00:00:00Z') } });

      const ali = await customer('Ali', '1000', { areaId: area.id });
      const invoice = (number: string, bookerId: string | null, date: Date) =>
        prisma.invoice.create({
          data: { invoiceNumber: number, customerId: ali.id, subtotal: '500', total: '500', createdById: adminId, orderBookerId: bookerId, date },
        });
      await invoice('NT-1', older.id, new Date('2026-09-20T05:00:00Z'));
      await invoice('NT-2', latest.id, new Date('2026-09-25T05:00:00Z'));
      // Not booked on a round: passed over.
      await invoice('NT-3', null, new Date('2026-09-28T05:00:00Z'));
      await turnOn();
      await sweep(DAY15);
      const row = await ladderRow(ali.id);
      expect(row.reminderStep).toBe(2);

      const withInvoiceBooker = await textOf(row, DAY15);
      expect(withInvoiceBooker.templateGroup).toBe('reminder2');
      expect(withInvoiceBooker.text).toContain('Hamare numainde Bilal is hafte aap ke paas aayenge');

      await prisma.invoice.deleteMany({ where: { customerId: ali.id } });
      expect((await textOf(row, DAY15)).text).toContain('Hamare numainde Imran is hafte');

      await prisma.userRoute.deleteMany({});
      // Version a names no due date, so the no-booker line is all that differs.
      expect((await textOf(row, DAY15)).text).toBe(reminderText(2, '1000', '2026-10-08'));
    });

    it('renders in Urdu when the setting is Urdu', async () => {
      const ali = await customer('Ali', '12500', { addressAs: 'علی بھائی' });
      await turnOn({ messageLanguage: 'URDU' });
      await sweep(DAY8);

      const out = await textOf(await ladderRow(ali.id), DAY8);

      expect(out.text).toBe(reminderText(1, '12500', '2026-10-08', { ...SIGNED, language: 'URDU' }));
    });

    it('rotates: the second reminder-1 text to a customer is version b', async () => {
      const ali = await customer('Ali');
      const other = await customer('Other');
      await turnOn();
      // Sent on an earlier ladder, well outside the 24-hour gap.
      const sent = {
        kind: 'REMINDER' as const,
        toPhone: '0300-1234567',
        status: 'SENT' as const,
        templateGroup: 'reminder1',
        createdAt: new Date('2026-08-10T05:00:00Z'),
      };
      await prisma.whatsAppMessage.create({ data: { ...sent, customerId: ali.id } });
      // Another group, or another customer, does not move Ali's rotation.
      await prisma.whatsAppMessage.create({ data: { ...sent, customerId: ali.id, templateGroup: 'reminderShort' } });
      await prisma.whatsAppMessage.create({ data: { ...sent, customerId: other.id } });
      await prisma.whatsAppMessage.create({ data: { ...sent, customerId: other.id } });
      await sweep(DAY8);

      expect((await textOf(await ladderRow(ali.id), DAY8)).text).toBe(reminderText(1, '1000', '2026-10-08', SIGNED, 1));
    });

    it('skips at send time when the customer has paid, been paused, opted out or been deactivated, with a reason', async () => {
      const paid = await customer('Paid');
      const paused = await customer('Paused');
      const optedOut = await customer('Opted out');
      const inactive = await customer('Inactive');
      await turnOn();
      expect(await sweep(DAY8)).toMatchObject({ queued: 4 });

      await entry(paid.id, 'PAYMENT', '-1000', new Date(DAY8.getTime() + HOUR));
      await prisma.customer.update({ where: { id: paused.id }, data: { remindersPaused: true } });
      await prisma.customer.update({ where: { id: optedOut.id }, data: { whatsappOptOut: true } });
      await prisma.customer.update({ where: { id: inactive.id }, data: { active: false } });
      const later = new Date(DAY8.getTime() + 2 * HOUR);

      expect(await renderOutgoing(await ladderRow(paid.id), later)).toEqual({
        type: 'skip',
        reason: 'The customer has paid since this reminder was queued.',
      });
      expect(await renderOutgoing(await ladderRow(paused.id), later)).toEqual({ type: 'skip', reason: 'Reminders are paused for this customer.' });
      expect(await renderOutgoing(await ladderRow(optedOut.id), later)).toEqual({
        type: 'skip',
        reason: 'The customer is marked “Don’t message”.',
      });
      expect(await renderOutgoing(await ladderRow(inactive.id), later)).toEqual({ type: 'skip', reason: 'The customer is inactive.' });
    });

    it('renders a manual reminder with the short wording and the full balance, still attaching the statement when asked', async () => {
      const ali = await customer('Ali', '1000', { addressAs: 'Ali bhai' });
      await entry(ali.id, 'INVOICE', '3000', DAY7);
      const settled = await customer('Settled', '0');
      await turnOn();
      const manual = { kind: 'REMINDER' as const, toPhone: '0300-1234567', priority: BULK_PRIORITY };
      const textRow = await prisma.whatsAppMessage.create({ data: { ...manual, customerId: ali.id } });
      const statementRow = await prisma.whatsAppMessage.create({
        data: { ...manual, customerId: ali.id, withStatement: true, rangeFrom: '2026-07-01' },
      });
      const expected = reminderText(null, '4000', null);

      expect(await renderOutgoing(textRow, DAY8)).toEqual({ type: 'text', text: expected, templateGroup: 'reminderShort' });

      const withStatement = await renderOutgoing(statementRow, DAY8);
      expect(withStatement.type).toBe('document');
      if (withStatement.type !== 'document') return;
      expect(withStatement.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(withStatement.fileName).toMatch(/\.pdf$/);
      expect(withStatement).toMatchObject({ caption: expected, templateGroup: 'reminderShort' });

      const nothingOwed = await prisma.whatsAppMessage.create({ data: { ...manual, customerId: settled.id } });
      expect(await renderOutgoing(nothingOwed, DAY8)).toEqual({ type: 'skip', reason: 'The customer has no balance to remind about.' });
    });
  });

  describe('the delivery log', () => {
    it('shows "Reminder 2 of 6" in the message log', async () => {
      await customer('Ali');
      await turnOn();
      await sweep(DAY15);

      const list = await request(app).get('/api/whatsapp/messages').set('Cookie', adminCookies).expect(200);

      expect(list.body.data[0]).toMatchObject({ kind: 'REMINDER', summary: 'Reminder 2 of 6', reminderStep: 2, automatic: true });
    });
  });

  describe('the queue', () => {
    it('sends a person’s message and a new invoice ahead of queued ladder reminders', async () => {
      for (let i = 0; i < 3; i += 1) await customer(`Debtor ${i}`, String(1000 + i));
      await turnOn();
      await sweep(DAY8);
      // Queued *after* the reminders, but a person, or a customer at the till, is waiting on them.
      const typed = await prisma.whatsAppMessage.create({ data: { toPhone: '0300-1234567', body: 'urgent', nextAttemptAt: DAY8 } });
      const invoice = await prisma.whatsAppMessage.create({
        data: { kind: 'INVOICE', toPhone: '0300-1234567', automatic: true, nextAttemptAt: DAY8 },
      });

      const claimed: (string | undefined)[] = [];
      for (let i = 0; i < 3; i += 1) claimed.push((await prismaOutbox.claim(new Date(DAY8.getTime() + MINUTE)))?.id);

      expect(claimed.slice(0, 2).sort()).toEqual([typed.id, invoice.id].sort());
      const third = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: claimed[2]! } });
      expect(third).toMatchObject({ kind: 'REMINDER', priority: REMINDER_PRIORITY });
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
});
