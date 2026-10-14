import type { Express } from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { EXPIRY_MS, GRACE_MS, InvoiceSweeper, prismaSweepStore } from '../../src/modules/whatsapp/auto-invoices.js';
import { enqueue, prismaOutbox } from '../../src/modules/whatsapp/outbox.js';
import { getSettings, updateSettings } from '../../src/modules/whatsapp/settings.js';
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

/**
 * Automatic sending of new invoices, against a real database and real sales.
 *
 * Sales are created through the API, exactly as the till does it, and the sweeper is
 * pointed at them with its clock moved forward — so what is proved is that the thing
 * which watches the ledger really does find a genuine posted sale, and leaves
 * everything else alone.
 */
suite('WhatsApp automatic invoices', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let managerCookies: string[];
  let senderCookies: string[];
  let customerId: string;
  let riceId: string;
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

    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    const grant = (slug: string, permission: string) =>
      prisma.role.create({ data: { slug, name: slug, permissions: { create: [{ permission }] } } });
    managerCookies = await signIn(app, await createTestUser({ roleId: (await grant('manager-only', PERMISSIONS.WHATSAPP_MANAGE)).id }));
    senderCookies = await signIn(app, await createTestUser({ roleId: (await grant('sender-only', PERMISSIONS.WHATSAPP_SEND)).id }));

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId, phone: '0300-1234567' } })
    ).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId: riceId, movementType: 'OPENING', quantity: '500' })
      .expect(201);
  });

  /** A real sale, made through the same endpoint the till uses. */
  const sell = async (forCustomer = customerId): Promise<string> => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({ customerId: forCustomer, items: [{ productId: riceId, quantity: '2', unitPrice: '150' }] })
      .expect(201);
    return response.body.data.invoice.id as string;
  };

  const switchOn = async (since: Date) => {
    await prisma.whatsAppSettings.upsert({
      where: { id: 1 },
      create: { id: 1, autoSendInvoices: true, autoSendInvoicesSince: since },
      update: { autoSendInvoices: true, autoSendInvoicesSince: since },
    });
  };

  const sweeperAt = (now: Date, connected = true) =>
    new InvoiceSweeper({
      store: prismaSweepStore,
      connection: { isConnected: () => connected },
      logger: pino({ level: 'silent' }) as never,
      now: () => now,
    });
  const later = (ms: number) => new Date(Date.now() + ms);

  const messages = () => prisma.whatsAppMessage.findMany({ orderBy: { createdAt: 'asc' } });

  describe('finding real sales', () => {
    it('queues a sale made after the switch was turned on, once the grace period has passed', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const invoiceId = await sell();

      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 1, skipped: 0 });

      const [row] = await messages();
      expect(row).toMatchObject({
        kind: 'INVOICE',
        status: 'QUEUED',
        invoiceId,
        customerId,
        toPhone: '0300-1234567',
        recipientName: 'Ali Traders',
        automatic: true,
        createdByName: 'Automatic',
        dedupeKey: `invoice:${invoiceId}`,
      });
      // 48 hours from the sale itself.
      const posted = await prisma.customerTransaction.findFirstOrThrow({ where: { invoiceId, type: 'INVOICE' } });
      expect(row?.expiresAt).toEqual(new Date(posted.createdAt.getTime() + EXPIRY_MS));
    });

    it('does not touch a sale until it is two minutes old', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();

      expect(await sweeperAt(later(GRACE_MS - 30_000)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);

      expect((await sweeperAt(later(GRACE_MS + 30_000)).sweep()).queued).toBe(1);
    });

    it('never sends a sale made before the switch was turned on', async () => {
      await sell();
      await switchOn(new Date(Date.now() + MINUTE));

      expect(await sweeperAt(later(10 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);
    });

    it('queues each sale once, however many times it sweeps', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      const sweeper = sweeperAt(later(5 * MINUTE));

      await sweeper.sweep();
      await sweeper.sweep();
      await sweeper.sweep();

      expect(await messages()).toHaveLength(1);
    });

    it('queues several sales, in order', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const first = await sell();
      const second = await sell();

      expect((await sweeperAt(later(5 * MINUTE)).sweep()).queued).toBe(2);

      expect((await messages()).map((row) => row.invoiceId)).toEqual([first, second]);
    });

    it('leaves a sale alone once it is older than 48 hours', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();

      expect(await sweeperAt(later(EXPIRY_MS + 5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
    });

    it('skips a sale that was cancelled during the grace period', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const invoiceId = await sell();
      await request(app).post(`/api/invoices/${invoiceId}/cancel`).set('Cookie', adminCookies).send({}).expect(200);

      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);
    });

    it('does nothing at all while the switch is off, or WhatsApp is not connected', async () => {
      await sell();
      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });

      await switchOn(new Date(Date.now() - 10 * MINUTE));
      expect(await sweeperAt(later(5 * MINUTE), false).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);

      // And once it is back, the sale is still there to be found.
      expect((await sweeperAt(later(5 * MINUTE)).sweep()).queued).toBe(1);
    });

    it('does nothing for a sale a person has already sent or queued by hand', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const invoiceId = await sell();
      await enqueue({ kind: 'INVOICE', toPhone: '0300-1234567', customerId, invoiceId });

      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(1);
      expect((await messages())[0]?.automatic).toBe(false);
    });

    it('ignores a customer with no phone number, and leaves no trace', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const walkIn = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Walk-in', typeId } })).id;
      await sell(walkIn);

      expect(await sweeperAt(later(5 * MINUTE)).sweep()).toEqual({ queued: 0, skipped: 0 });
      expect(await messages()).toHaveLength(0);
    });

    it('picks the sale up if a number is added within the window', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      const walkIn = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Walk-in', typeId } })).id;
      await sell(walkIn);
      await sweeperAt(later(5 * MINUTE)).sweep();

      await prisma.customer.update({ where: { id: walkIn }, data: { phone: '0345 7654321' } });

      expect((await sweeperAt(later(6 * MINUTE)).sweep()).queued).toBe(1);
    });

    it('shows a number that cannot be messaged as skipped, once, so it can be fixed', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await prisma.customer.update({ where: { id: customerId }, data: { phone: '042 35123456' } });
      await sell();
      const sweeper = sweeperAt(later(5 * MINUTE));

      expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 1 });
      expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });

      const [row] = await messages();
      expect(row).toMatchObject({ status: 'SKIPPED', automatic: true, createdByName: 'Automatic' });
      expect(row?.reason).toMatch(/landline/i);
    });
  });

  describe('messages that run out of time', () => {
    const queueExpiring = async (expiresAt: Date) => {
      const row = await prisma.whatsAppMessage.create({
        data: { kind: 'TEXT', toPhone: '0300-1234567', body: 'hi', automatic: true, expiresAt, nextAttemptAt: new Date(Date.now() - MINUTE) },
      });
      return row.id;
    };

    it('is never handed to the sender once its time has gone, even before the sweep marks it', async () => {
      await queueExpiring(new Date(Date.now() - MINUTE));

      expect(await prismaOutbox.claim(new Date())).toBeNull();
    });

    it('is handed over while it still has time', async () => {
      await queueExpiring(new Date(Date.now() + 10 * MINUTE));

      expect((await prismaOutbox.claim(new Date()))?.status).toBe('SENDING');
    });

    it('is marked skipped, with a reason, by the sweep', async () => {
      const expired = await queueExpiring(new Date(Date.now() - MINUTE));
      const fresh = await queueExpiring(new Date(Date.now() + 10 * MINUTE));
      const manual = (await prisma.whatsAppMessage.create({ data: { toPhone: '0300-1234567', body: 'hi' } })).id;

      expect(await prismaOutbox.expireDue(new Date())).toBe(1);

      const rows = await prisma.whatsAppMessage.findMany({ where: { id: { in: [expired, fresh, manual] } } });
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(expired)).toMatchObject({ status: 'SKIPPED' });
      expect(byId.get(expired)?.reason).toMatch(/waited too long/i);
      // Only waiting messages with a deadline are touched: a typed message waits as long as it takes.
      expect(byId.get(fresh)?.status).toBe('QUEUED');
      expect(byId.get(manual)?.status).toBe('QUEUED');
    });

    it('leaves a message that has already been sent, whatever its deadline', async () => {
      const sent = await prisma.whatsAppMessage.create({
        data: { toPhone: '0300-1234567', body: 'hi', status: 'SENT', sentAt: new Date(), expiresAt: new Date(Date.now() - MINUTE) },
      });

      await prismaOutbox.expireDue(new Date());

      expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe('SENT');
    });
  });

  describe('the settings', () => {
    it('start off, and a missing row means off', async () => {
      expect(await getSettings()).toMatchObject({ autoSendInvoices: false, autoSendInvoicesSince: null });
    });

    it('start the clock when switched on, and clear it when switched off', async () => {
      const now = new Date('2026-10-14T07:00:00Z');

      const on = await updateSettings({ autoSendInvoices: true }, { name: 'Owner' }, now);
      expect(on).toMatchObject({ autoSendInvoices: true, autoSendInvoicesSince: now.toISOString() });

      const off = await updateSettings({ autoSendInvoices: false }, { name: 'Owner' }, new Date('2026-10-14T09:00:00Z'));
      expect(off).toMatchObject({ autoSendInvoices: false, autoSendInvoicesSince: null });
    });

    it('keep the original start when "on" is saved again, so waiting invoices are not dropped', async () => {
      const first = new Date('2026-10-14T07:00:00Z');
      await updateSettings({ autoSendInvoices: true }, { name: 'Owner' }, first);

      const again = await updateSettings({ autoSendInvoices: true }, { name: 'Owner' }, new Date('2026-10-14T12:00:00Z'));

      expect(again.autoSendInvoicesSince).toBe(first.toISOString());
    });

    it('start a fresh clock if switched off and on again, never reaching back across the gap', async () => {
      await updateSettings({ autoSendInvoices: true }, { name: 'Owner' }, new Date('2026-10-14T07:00:00Z'));
      await updateSettings({ autoSendInvoices: false }, { name: 'Owner' }, new Date('2026-10-14T08:00:00Z'));

      const back = await updateSettings({ autoSendInvoices: true }, { name: 'Owner' }, new Date('2026-10-14T10:00:00Z'));

      expect(back.autoSendInvoicesSince).toBe('2026-10-14T10:00:00.000Z');
    });
  });

  describe('GET and PUT /api/whatsapp/settings', () => {
    it('are the manager’s alone', async () => {
      await request(app).get('/api/whatsapp/settings').expect(401);
      await request(app).put('/api/whatsapp/settings').send({ autoSendInvoices: true }).expect(401);
      for (const cookies of [staffCookies, senderCookies]) {
        await request(app).get('/api/whatsapp/settings').set('Cookie', cookies).expect(403);
        await request(app).put('/api/whatsapp/settings').set('Cookie', cookies).send({ autoSendInvoices: true }).expect(403);
      }
      await request(app).get('/api/whatsapp/settings').set('Cookie', managerCookies).expect(200);
    });

    it('report off by default, switch on, and say since when', async () => {
      const before = await request(app).get('/api/whatsapp/settings').set('Cookie', adminCookies).expect(200);
      expect(before.body.data).toMatchObject({ autoSendInvoices: false, autoSendInvoicesSince: null });

      const saved = await request(app).put('/api/whatsapp/settings').set('Cookie', adminCookies).send({ autoSendInvoices: true }).expect(200);

      expect(saved.body.data.autoSendInvoices).toBe(true);
      expect(Date.now() - new Date(saved.body.data.autoSendInvoicesSince).getTime()).toBeLessThan(10_000);
      const stored = await prisma.whatsAppSettings.findUniqueOrThrow({ where: { id: 1 } });
      expect(stored.updatedByName).toBeTruthy();
    });

    it('refuse an empty change or a wrong type', async () => {
      await request(app).put('/api/whatsapp/settings').set('Cookie', adminCookies).send({}).expect(422);
      await request(app).put('/api/whatsapp/settings').set('Cookie', adminCookies).send({ autoSendInvoices: 'yes' }).expect(422);
    });
  });

  describe('the delivery log', () => {
    it('marks automatic messages, so nobody wonders who sent them', async () => {
      await switchOn(new Date(Date.now() - 10 * MINUTE));
      await sell();
      await sweeperAt(later(5 * MINUTE)).sweep();
      await prisma.whatsAppMessage.create({ data: { toPhone: '0300-1234567', body: 'typed by a person' } });

      const list = await request(app).get('/api/whatsapp/messages').set('Cookie', senderCookies).expect(200);

      const byKind = new Map(list.body.data.map((item: { kind: string; automatic: boolean }) => [item.kind, item.automatic]));
      expect(byKind.get('INVOICE')).toBe(true);
      expect(byKind.get('TEXT')).toBe(false);
      expect(list.body.data.find((item: { kind: string }) => item.kind === 'INVOICE').createdByName).toBe('Automatic');
    });
  });
});
