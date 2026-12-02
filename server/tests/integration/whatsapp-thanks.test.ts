import type { Express } from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { refreshRecoveryCache } from '../../src/modules/recovery/status-cache.js';
import { EXPIRY_MS, GRACE_MS } from '../../src/modules/whatsapp/auto-invoices.js';
import { ThankYouSweeper, prismaThanksStore } from '../../src/modules/whatsapp/auto-thanks.js';
import { LadderSweeper, prismaLadderStore } from '../../src/modules/whatsapp/ladder.js';
import type { Message } from '../../src/modules/whatsapp/outbox.js';
import { renderOutgoing } from '../../src/modules/whatsapp/render.js';
import { invoiceMessage, thankYouMessage } from '../../src/modules/whatsapp/templates.js';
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

const MINUTE = 60_000;
const GONE = 'The payment is no longer on the customer’s account.';

/**
 * The wording itself is pinned in tests/unit/whatsapp-templates.test.ts. Here the question is
 * whether the right amounts, balance, language, version and signer reach it, so a message is
 * compared with the template given exactly those.
 */
const SIGNED: Voice = { language: 'ROMAN_URDU', sender: 'Naimat', shop: 'Naimat Traders', currency: 'PKR' };
const UNSIGNED: Voice = { ...SIGNED, sender: null };

/**
 * Thank-you messages for payments, and the new invoice caption, against a real database.
 *
 * Payments and sales are made through the API exactly as the till does it, and the
 * sweeper is pointed at them with its clock moved forward. What is queued is checked
 * row by row; what is *built* from a row at the moment of sending (`renderOutgoing`) is
 * checked against the ledger as it stands then.
 */
suite('WhatsApp thank-you messages and the new invoice caption', () => {
  let app: Express;
  let adminId: string;
  let adminCookies: string[];
  let staffCookies: string[];
  let typeId: string;
  let customerId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppMessage.deleteMany({});
    await prisma.whatsAppSettings.deleteMany({});
    await prisma.recoverySettings.deleteMany({});
    await createBusinessRecord();

    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await newCustomer('Ali Traders')).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId: riceId, movementType: 'OPENING', quantity: '500' })
      .expect(201);
  });

  const newCustomer = (name: string, extra: { phone?: string | null; whatsappOptOut?: boolean; addressAs?: string } = {}) =>
    prisma.customer.create({
      data: {
        code: customerCodeFixture(),
        name,
        typeId,
        phone: extra.phone === undefined ? '0300-1234567' : extra.phone,
        whatsappOptOut: extra.whatsappOptOut ?? false,
        addressAs: extra.addressAs ?? null,
      },
    });

  /** A payment on its own, recorded as the Payments screen does. Returns the payment's id. */
  const pay = async (amount: string, forCustomer = customerId): Promise<string> => {
    const response = await request(app)
      .post('/api/payments')
      .set('Cookie', staffCookies)
      .send({ partyType: 'CUSTOMER', customerId: forCustomer, amount, paymentMethod: 'Cash' })
      .expect(201);
    return response.body.data.payment.id as string;
  };

  /** A sale of 2 × 150 = 300, of which `paid` is taken on the spot. Returns the invoice's id. */
  const sell = async (paid?: string, forCustomer = customerId): Promise<string> => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({
        customerId: forCustomer,
        items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
        ...(paid ? { paidAmount: paid } : {}),
      })
      .expect(201);
    return response.body.data.invoice.id as string;
  };

  const switchOn = (since: Date, extra: { messageLanguage?: 'ROMAN_URDU' | 'URDU'; senderName?: string | null } = {}) => {
    const data = { autoSendThankYou: true, autoSendThankYouSince: since, senderName: 'Naimat', ...extra };
    return prisma.whatsAppSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  };

  const sweeperAt = (now: Date, connected = true) =>
    new ThankYouSweeper({
      store: prismaThanksStore,
      connection: { isConnected: () => connected },
      logger: pino({ level: 'silent' }) as never,
      now: () => now,
    });
  const later = (ms: number) => new Date(Date.now() + ms);

  const messages = () => prisma.whatsAppMessage.findMany({ orderBy: { createdAt: 'asc' } });
  const thanksFor = (paymentId: string): Promise<Message> =>
    prisma.whatsAppMessage.findFirstOrThrow({ where: { dedupeKey: `thanks:${paymentId}` } });

  describe('queuing', () => {
    it('queues one thank-you per customer payment after the switch, after 2 minutes, within 48 hours', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const paymentId = await pay('100');

      // Not until the payment is two minutes old.
      expect(await sweeperAt(later(GRACE_MS - 30_000)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);

      expect(await sweeperAt(later(GRACE_MS + 30_000)).sweep()).toEqual({ queued: 1, skipped: 0 });

      const [row] = await messages();
      expect(row).toMatchObject({
        kind: 'THANKS',
        status: 'QUEUED',
        paymentId,
        customerId,
        toPhone: '0300-1234567',
        recipientName: 'Ali Traders',
        automatic: true,
        createdByName: 'Automatic',
        priority: 0,
        dedupeKey: `thanks:${paymentId}`,
      });
      // 48 hours from the payment's ledger entry.
      const entry = await prisma.customerTransaction.findFirstOrThrow({ where: { referenceId: paymentId } });
      expect(row?.expiresAt).toEqual(new Date(entry.createdAt.getTime() + EXPIRY_MS));
    });

    it('thanks each payment once, however many times it sweeps', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await pay('100');
      await pay('50');
      const sweeper = sweeperAt(later(5 * MINUTE));

      await sweeper.sweep();
      await sweeper.sweep();
      await sweeper.sweep();

      expect(await messages()).toHaveLength(2);
    });

    it('never thanks a payment made before the switch was turned on', async () => {
      await pay('100');
      await switchOn(new Date(Date.now() + MINUTE));

      expect(await sweeperAt(later(10 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);
    });

    it('leaves a payment alone once it is older than 48 hours', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await pay('100');

      expect(await sweeperAt(later(EXPIRY_MS + 5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
    });

    it('does nothing while the switch is off or WhatsApp is not connected', async () => {
      await pay('100');
      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });

      await switchOn(new Date(Date.now() - 10 * MINUTE));
      expect(await sweeperAt(later(5 * MINUTE), false).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);

      expect((await sweeperAt(later(5 * MINUTE)).sweep()).queued).toBe(1);
    });

    it('never thanks a payment taken on the sale', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      // The sale's own payment has a ledger entry that carries the invoice.
      await sell('200');
      const own = await pay('100');

      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 1, skipped: 0 });

      expect((await messages()).map((row) => row.paymentId)).toEqual([own]);
    });

    it('leaves out opted-out customers and customers with no phone; shows a bad number as skipped', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const optedOut = await newCustomer('Quiet Co', { whatsappOptOut: true });
      const noPhone = await newCustomer('Walk-in', { phone: null });
      const blank = await newCustomer('Blank Phone', { phone: '   ' });
      const landline = await newCustomer('Landline Store', { phone: '042 35123456' });
      for (const customer of [optedOut, noPhone, blank]) await pay('100', customer.id);
      const landlinePayment = await pay('100', landline.id);
      const good = await pay('100');
      const sweeper = sweeperAt(later(5 * MINUTE));

      expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 1 });
      // The bad number is recorded once, not every half minute.
      expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });

      const rows = await messages();
      expect(rows.map((row) => row.paymentId ?? row.dedupeKey).sort()).toEqual([good, `thanks:${landlinePayment}`].sort());
      const skipped = await thanksFor(landlinePayment);
      expect(skipped).toMatchObject({ kind: 'THANKS', status: 'SKIPPED', automatic: true, createdByName: 'Automatic' });
      expect(skipped.reason).toMatch(/landline/i);
    });

    it('picks the payment up if a number is added within the window', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const walkIn = await newCustomer('Walk-in', { phone: null });
      await pay('100', walkIn.id);
      await sweeperAt(later(5 * MINUTE)).sweep();

      await prisma.customer.update({ where: { id: walkIn.id }, data: { phone: '0345 7654321' } });

      expect((await sweeperAt(later(6 * MINUTE)).sweep()).queued).toBe(1);
    });

    it('does not count a thank-you towards the 24-hour reminder gap', async () => {
      // Invoiced 1 Oct 10:00 (Karachi); reminder 1 falls on 9 Oct. A thank-you went an hour earlier.
      const day8 = new Date('2026-10-09T05:00:00Z');
      await prisma.customerTransaction.create({
        data: { customerId, type: 'INVOICE', amount: '1000', createdById: adminId, createdAt: new Date('2026-10-01T05:00:00Z') },
      });
      await prisma.whatsAppSettings.upsert({
        where: { id: 1 },
        create: { id: 1, remindersEnabled: true, remindersSince: new Date('2026-09-01T05:00:00Z') },
        update: { remindersEnabled: true, remindersSince: new Date('2026-09-01T05:00:00Z') },
      });
      await prisma.whatsAppMessage.create({
        data: {
          kind: 'THANKS',
          status: 'SENT',
          toPhone: '0300-1234567',
          customerId,
          automatic: true,
          createdAt: new Date(day8.getTime() - 60 * MINUTE),
          sentAt: new Date(day8.getTime() - 60 * MINUTE),
        },
      });
      await refreshRecoveryCache(day8);

      const ladder = new LadderSweeper({
        store: prismaLadderStore,
        connection: { isConnected: () => true },
        logger: pino({ level: 'silent' }) as never,
        now: () => day8,
      });

      expect(await ladder.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });
    });
  });

  describe('the delivery log', () => {
    it('names the message by what it is', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await pay('100');
      await sweeperAt(later(5 * MINUTE)).sweep();

      const list = await request(app).get('/api/whatsapp/messages').set('Cookie', adminCookies).expect(200);

      expect(list.body.data[0]).toMatchObject({ kind: 'THANKS', summary: 'Thank-you for a payment', automatic: true });
    });
  });

  describe('what is built at the moment of sending', () => {
    const queued = async (paymentId: string) => {
      await sweeperAt(later(5 * MINUTE)).sweep();
      return thanksFor(paymentId);
    };

    it('thanks with the amount and the balance left', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      const paymentId = await pay('100');

      const out = await renderOutgoing(await queued(paymentId));

      expect(out).toEqual({
        type: 'text',
        text: thankYouMessage({ amount: '100', balance: '200' }, SIGNED, 0).text,
        templateGroup: 'thanks',
      });
    });

    it('uses the clear wording when nothing is left', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      await pay('100');
      const last = await pay('200');

      const out = await renderOutgoing(await queued(last));

      expect(out).toEqual({
        type: 'text',
        text: thankYouMessage({ amount: '200', balance: '0' }, SIGNED, 0).text,
        templateGroup: 'thanksClear',
      });
    });

    it('uses the clear wording when the customer is now in credit', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      const paymentId = await pay('500');

      const out = await renderOutgoing(await queued(paymentId));

      expect(out).toMatchObject({ type: 'text', templateGroup: 'thanksClear' });
    });

    it('writes in the chosen language, and leaves out the name the shop calls the customer', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE), { messageLanguage: 'URDU' });
      await prisma.customer.update({ where: { id: customerId }, data: { addressAs: 'Ahmed bhai' } });
      await sell();
      const paymentId = await pay('100');

      const out = await renderOutgoing(await queued(paymentId));

      // The template is given no name at all, so this also proves "Ahmed bhai" is not sent.
      expect(out).toMatchObject({
        type: 'text',
        text: thankYouMessage({ amount: '100', balance: '200' }, { ...SIGNED, language: 'URDU' }, 0).text,
      });
    });

    it('rotates the wording by the thank-yous already sent to this customer', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      const paymentId = await pay('100');
      await prisma.whatsAppMessage.create({
        data: { kind: 'THANKS', status: 'SENT', toPhone: '0300-1234567', customerId, templateGroup: 'thanks', sentAt: new Date() },
      });
      // A clear thank-you is another group: it does not move this one on.
      await prisma.whatsAppMessage.create({
        data: { kind: 'THANKS', status: 'SENT', toPhone: '0300-1234567', customerId, templateGroup: 'thanksClear', sentAt: new Date() },
      });

      const out = await renderOutgoing(await queued(paymentId));

      expect(out).toMatchObject({
        type: 'text',
        text: thankYouMessage({ amount: '100', balance: '200' }, SIGNED, 1).text,
      });
    });

    it('skips when the payment’s ledger entry is gone', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      const paymentId = await pay('100');
      const message = await queued(paymentId);
      await prisma.customerTransaction.deleteMany({ where: { referenceId: paymentId } });

      expect(await renderOutgoing(message)).toEqual({ type: 'skip', reason: GONE });
    });

    it('skips a customer who was marked “Don’t message” while it waited', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const paymentId = await pay('100');
      const message = await queued(paymentId);
      await prisma.customer.update({ where: { id: customerId }, data: { whatsappOptOut: true } });

      expect(await renderOutgoing(message)).toEqual({ type: 'skip', reason: 'The customer is marked “Don’t message”.' });
    });

    it('skips a message that names no payment', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const message = await queued(await pay('100'));

      expect(await renderOutgoing({ ...message, paymentId: null })).toMatchObject({ type: 'skip' });
    });
  });

  describe('the new invoice caption', () => {
    /** The invoice dated 1 Oct 2026, 12:00 in Karachi, so its due date does not depend on the day the suite runs. */
    const dated = async (invoiceId: string) => {
      await prisma.invoice.update({ where: { id: invoiceId }, data: { date: new Date('2026-10-01T07:00:00Z') } });
      return prisma.whatsAppMessage.create({
        data: { kind: 'INVOICE', toPhone: '0300-1234567', recipientName: 'Ali Traders', customerId, invoiceId },
      });
    };

    const caption = async (message: Message) => {
      const out = await renderOutgoing(message);
      if (out.type !== 'document') throw new Error(`Expected a document, got ${JSON.stringify(out)}`);
      expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      return out;
    };

    it('captions the bill with what was paid, the balance, and a due date of the invoice date plus the agreed days', async () => {
      await prisma.whatsAppSettings.create({ data: { id: 1, senderName: 'Naimat' } });
      const invoiceId = await sell('100');
      const message = await dated(invoiceId);
      const { invoiceNumber } = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });

      const out = await caption(message);

      expect(out.caption).toBe(
        invoiceMessage({ invoiceNumber, total: '300', paid: '100', balance: '200', dueDate: '2026-10-08' }, SIGNED, 0).text,
      );
      expect(out.templateGroup).toBe('invoice');
    });

    it('moves the due date with the agreed days', async () => {
      await prisma.recoverySettings.create({ data: { id: 1, agreedDays: 20 } });
      const message = await dated(await sell('100'));

      expect((await caption(message)).caption).toContain('*Payment Due Date:* *21 October*');
    });

    it('shows the customer’s whole balance now, not just this sale', async () => {
      await prisma.customerTransaction.create({
        data: {
          customerId,
          type: 'ADJUSTMENT',
          amount: '1000',
          createdById: adminId,
          createdAt: new Date('2026-09-01T07:00:00Z'),
        },
      });
      const message = await dated(await sell('100'));
      // Paid after the sale was queued: the caption reads the ledger when it is sent.
      await pay('50');

      const out = await caption(message);

      expect(out.caption).toContain('*Bill Amount:* *Rs 300*\n*Paid Today:* *Rs 100*');
      expect(out.caption).toContain('*Total Outstanding Balance:* *Rs 1,150*');
    });

    it('says it is paid in full when nothing is owed', async () => {
      const invoiceId = await sell('300');
      const message = await dated(invoiceId);
      const { invoiceNumber } = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });

      const out = await caption(message);

      expect(out.caption).toBe(
        invoiceMessage({ invoiceNumber, total: '300', paid: '300', balance: '0', dueDate: '2026-10-08' }, UNSIGNED, 0).text,
      );
      expect(out.templateGroup).toBe('invoicePaid');
    });

    it('leaves out the paid line when nothing was paid on the sale', async () => {
      const message = await dated(await sell());

      const out = await caption(message);

      expect(out.caption).toContain('*Bill Amount:* *Rs 300*\n*Total Outstanding Balance:* *Rs 300*\n*Payment Due Date:* *8 October*');
      expect(out.caption).not.toContain('Paid Today');
    });

    it('rotates the wording by the invoices already sent to this customer', async () => {
      const invoiceId = await sell('100');
      const message = await dated(invoiceId);
      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      await prisma.whatsAppMessage.create({
        data: { kind: 'INVOICE', status: 'SENT', toPhone: '0300-1234567', customerId, templateGroup: 'invoice', sentAt: new Date() },
      });

      const out = await caption(message);

      expect(out.caption).toBe(
        invoiceMessage(
          { invoiceNumber: invoice.invoiceNumber, total: '300', paid: '100', balance: '200', dueDate: '2026-10-08' },
          UNSIGNED,
          1,
        ).text,
      );
    });
  });
});
