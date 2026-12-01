import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { BULK_LIMIT, BULK_PRIORITY } from '../../src/modules/whatsapp/bulk-reminders.js';
import { whatsapp } from '../../src/modules/whatsapp/connection.js';
import { prismaOutbox } from '../../src/modules/whatsapp/outbox.js';
import { REMINDER_PRIORITY } from '../../src/modules/whatsapp/ladder.js';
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
 * Reminding a whole list at once.
 *
 * One press can reach hundreds of customers, so what is tested here is mostly
 * restraint: the preview that queues nothing, who is left out and why, that pressing
 * twice does nothing new, and that a flood of reminders never goes ahead of a person.
 */
suite('WhatsApp bulk reminders', () => {
  let app: Express;
  let adminId: string;
  let adminCookies: string[];
  let staffCookies: string[];
  let senderOnlyCookies: string[];
  let typeId: string;
  let iqbalTown: string;
  let modelColony: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppMessage.deleteMany({});
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    const role = await prisma.role.create({
      data: { slug: 'sender-only', name: 'sender-only', permissions: { create: [{ permission: PERMISSIONS.WHATSAPP_SEND }] } },
    });
    senderOnlyCookies = await signIn(app, await createTestUser({ roleId: role.id }));
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    iqbalTown = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } })).id;
    modelColony = (await prisma.recoveryArea.create({ data: { name: 'Model Colony', routeDay: 'TUESDAY' } })).id;
  });

  const on = () =>
    vi.spyOn(whatsapp, 'getStatus').mockReturnValue({
      enabled: true,
      state: 'CONNECTED',
      qr: null,
      phone: null,
      connectedAt: null,
      message: null,
      retryInSeconds: null,
      attempts: null,
    });

  const customer = async (
    name: string,
    owes: string,
    extra: { phone?: string | null; active?: boolean; whatsappOptOut?: boolean; areaId?: string | null } = {},
  ) => {
    const created = await prisma.customer.create({
      data: {
        code: customerCodeFixture(),
        name,
        typeId,
        phone: extra.phone === undefined ? '0300-1234567' : extra.phone,
        active: extra.active ?? true,
        whatsappOptOut: extra.whatsappOptOut ?? false,
        areaId: extra.areaId ?? null,
      },
    });
    if (Number(owes) !== 0) {
      await prisma.customerTransaction.create({ data: { customerId: created.id, type: 'INVOICE', amount: owes, createdById: adminId } });
    }
    return created;
  };

  const bulk = (body: object = {}, cookies = adminCookies) => request(app).post('/api/whatsapp/reminders/bulk').set('Cookie', cookies).send(body);
  const rows = () => prisma.whatsAppMessage.findMany({ orderBy: { createdAt: 'asc' } });

  describe('the preview', () => {
    it('says who would be reminded, and queues nothing', async () => {
      on();
      await customer('Ali', '500');
      await customer('Bilal', '300');

      const response = await bulk({ dryRun: true }).expect(200);

      expect(response.body.data).toMatchObject({ dryRun: true, matched: 2, queued: 2, alreadyWaiting: 0, skipped: [], truncated: false });
      expect(await rows()).toHaveLength(0);
    });

    it('leaves out, and explains, everyone who cannot or should not be messaged', async () => {
      on();
      await customer('Reachable', '500');
      await customer('Opted out', '400', { whatsappOptOut: true });
      await customer('No phone', '300', { phone: null });
      await customer('Blank phone', '250', { phone: '  ' });
      await customer('Landline', '200', { phone: '042 35123456' });

      const response = await bulk({ dryRun: true }).expect(200);

      const { data } = response.body;
      expect(data).toMatchObject({ matched: 5, queued: 1 });
      const reasons = new Map(data.skipped.map((item: { name: string; reason: string }) => [item.name, item.reason]));
      expect(reasons.get('Opted out')).toMatch(/don’t message/i);
      expect(reasons.get('No phone')).toMatch(/no phone number/i);
      expect(reasons.get('Blank phone')).toMatch(/no phone number/i);
      expect(reasons.get('Landline')).toMatch(/landline/i);
    });

    it('never matches a customer who owes nothing or holds an advance', async () => {
      on();
      await customer('Owes', '500');
      await customer('Settled', '0');
      const advance = await customer('Advance', '0');
      await prisma.customerTransaction.create({ data: { customerId: advance.id, type: 'PAYMENT', amount: '-200', createdById: adminId } });

      const response = await bulk({ dryRun: true }).expect(200);

      expect(response.body.data).toMatchObject({ matched: 1, queued: 1 });
    });

    it('counts a customer who already has a reminder waiting, rather than queuing another', async () => {
      on();
      const ali = await customer('Ali', '500');
      await customer('Bilal', '300');
      await prisma.whatsAppMessage.create({ data: { kind: 'REMINDER', toPhone: '0300-1234567', customerId: ali.id } });

      const response = await bulk({ dryRun: true }).expect(200);

      expect(response.body.data).toMatchObject({ matched: 2, queued: 1, alreadyWaiting: 1 });
    });
  });

  describe('queuing', () => {
    it('queues one reminder per customer, in the sender’s name, biggest balance first', async () => {
      on();
      await customer('Small', '100');
      await customer('Large', '9000');
      await customer('Medium', '2500');

      const response = await bulk().expect(200);

      expect(response.body.data).toMatchObject({ dryRun: false, matched: 3, queued: 3, alreadyWaiting: 0 });
      const stored = await rows();
      expect(stored.map((row) => row.recipientName)).toEqual(['Large', 'Medium', 'Small']);
      expect(stored[0]).toMatchObject({
        kind: 'REMINDER',
        status: 'QUEUED',
        withStatement: false,
        rangeFrom: null,
        automatic: false,
        priority: BULK_PRIORITY,
        customerId: expect.any(String),
      });
      expect(stored[0]?.createdByName).toBeTruthy();
      expect(stored[0]?.createdByName).not.toBe('Automatic');
    });

    it('expires in about three days, so a reminder that waited out a long weekend is not sent stale', async () => {
      on();
      await customer('Ali', '500');

      await bulk().expect(200);

      const [row] = await rows();
      const days = ((row?.expiresAt?.getTime() ?? 0) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(2.9);
      expect(days).toBeLessThan(3.1);
    });

    it('attaches a 90-day statement when asked', async () => {
      on();
      await customer('Ali', '500');

      await bulk({ withStatement: true }).expect(200);

      const [row] = await rows();
      expect(row?.withStatement).toBe(true);
      const expected = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
      // Local date in Karachi can differ from UTC's by at most a day.
      expect(Math.abs(new Date(row!.rangeFrom!).getTime() - new Date(expected).getTime())).toBeLessThanOrEqual(86_400_000);
    });

    it('does nothing new when pressed twice', async () => {
      on();
      await customer('Ali', '500');
      await customer('Bilal', '300');
      await bulk().expect(200);

      const second = await bulk().expect(200);

      expect(second.body.data).toMatchObject({ queued: 0, alreadyWaiting: 2 });
      expect(await rows()).toHaveLength(2);
    });

    it('reminds again once the first has gone', async () => {
      on();
      await customer('Ali', '500');
      await bulk().expect(200);
      await prisma.whatsAppMessage.updateMany({ data: { status: 'SENT', sentAt: new Date() } });

      const again = await bulk().expect(200);

      expect(again.body.data.queued).toBe(1);
      expect(await rows()).toHaveLength(2);
    });

    it('treats text and statement reminders as different things', async () => {
      on();
      await customer('Ali', '500');
      await bulk().expect(200);

      const withStatement = await bulk({ withStatement: true }).expect(200);

      expect(withStatement.body.data).toMatchObject({ queued: 1, alreadyWaiting: 0 });
    });

    it('queues nothing for the people it leaves out', async () => {
      on();
      await customer('Reachable', '500');
      await customer('Opted out', '400', { whatsappOptOut: true });
      await customer('Landline', '200', { phone: '042 35123456' });

      const response = await bulk().expect(200);

      expect(response.body.data).toMatchObject({ queued: 1 });
      expect(response.body.data.skipped).toHaveLength(2);
      expect((await rows()).map((row) => row.recipientName)).toEqual(['Reachable']);
    });
  });

  describe('choosing who', () => {
    it('follows the route filter, so one route can be reminded on its own', async () => {
      on();
      await customer('In Iqbal Town', '500', { areaId: iqbalTown });
      await customer('In Model Colony', '400', { areaId: modelColony });
      await customer('On no route', '300');

      const iqbal = await bulk({ filter: { areaId: iqbalTown }, dryRun: true }).expect(200);
      const none = await bulk({ filter: { areaId: 'none' }, dryRun: true }).expect(200);
      const all = await bulk({ filter: { areaId: 'all' }, dryRun: true }).expect(200);

      expect(iqbal.body.data.matched).toBe(1);
      expect(none.body.data.matched).toBe(1);
      expect(all.body.data.matched).toBe(3);

      await bulk({ filter: { areaId: iqbalTown } }).expect(200);
      expect((await rows()).map((row) => row.recipientName)).toEqual(['In Iqbal Town']);
    });

    it('follows the search box', async () => {
      on();
      await customer('Ali Traders', '500');
      await customer('Bilal Store', '400');

      const response = await bulk({ filter: { search: 'bilal' }, dryRun: true }).expect(200);

      expect(response.body.data.matched).toBe(1);
    });

    it('includes only active customers unless asked for the others', async () => {
      on();
      await customer('Active', '500');
      await customer('Closed', '400', { active: false });

      expect((await bulk({ dryRun: true }).expect(200)).body.data.matched).toBe(1);
      expect((await bulk({ filter: { status: 'all' }, dryRun: true }).expect(200)).body.data.matched).toBe(2);
      expect((await bulk({ filter: { status: 'inactive' }, dryRun: true }).expect(200)).body.data.matched).toBe(1);
    });

    it('stops at the limit and says it did', async () => {
      on();
      const total = BULK_LIMIT + 5;
      const created = await prisma.customer.createManyAndReturn({
        data: Array.from({ length: total }, (_, index) => ({
          code: `C-BULK-${index}`,
          name: `Customer ${String(index).padStart(4, '0')}`,
          typeId,
          phone: '0300-1234567',
        })),
        select: { id: true },
      });
      await prisma.customerTransaction.createMany({
        data: created.map((row, index) => ({ customerId: row.id, type: 'INVOICE' as const, amount: String(1000 + index), createdById: adminId })),
      });

      const response = await bulk({ dryRun: true }).expect(200);

      expect(response.body.data).toMatchObject({ matched: BULK_LIMIT, truncated: true });
    }, 60_000);
  });

  describe('where it goes in the queue', () => {
    it('behind a message a person typed, ahead of the scheduled reminders', async () => {
      on();
      await customer('Ali', '500');
      await bulk().expect(200);
      const scheduled = await prisma.whatsAppMessage.create({
        data: { kind: 'REMINDER', toPhone: '0300-9999999', priority: REMINDER_PRIORITY, automatic: true, nextAttemptAt: new Date(Date.now() - 60_000) },
      });
      const typed = await prisma.whatsAppMessage.create({ data: { toPhone: '0300-1234567', body: 'urgent', nextAttemptAt: new Date(Date.now() + 1000) } });

      const order: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const claimed = await prismaOutbox.claim(new Date(Date.now() + 5000));
        if (claimed) order.push(claimed.id);
      }

      const bulkRow = (await rows()).find((row) => row.priority === BULK_PRIORITY)!;
      expect(order).toEqual([typed.id, bulkRow.id, scheduled.id]);
    });
  });

  describe('who may press it', () => {
    it('refuses anyone not signed in, without permission to send, or without permission to see credits', async () => {
      on();
      await customer('Ali', '500');

      await request(app).post('/api/whatsapp/reminders/bulk').send({}).expect(401);
      await bulk({}, staffCookies).expect(403);
      await bulk({}, senderOnlyCookies).expect(403);
      expect(await rows()).toHaveLength(0);
    });

    it('refuses while WhatsApp is switched off', async () => {
      await customer('Ali', '500');

      const response = await bulk().expect(409);

      expect(response.body.error.message).toMatch(/switched off/i);
      expect(await rows()).toHaveLength(0);
    });

    it('refuses a route that is not one', async () => {
      on();

      await bulk({ filter: { areaId: 'not-a-route' } }).expect(422);
      await bulk({ filter: { status: 'sleeping' } }).expect(422);
    });
  });
});
