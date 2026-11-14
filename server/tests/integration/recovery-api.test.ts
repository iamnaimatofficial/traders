import { LedgerEntryType } from '@prisma/client';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { refreshRecoveryCache } from '../../src/modules/recovery/status-cache.js';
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
 * Recovery status on the Credits list, the customer ledger and the customer record,
 * and pausing and resuming reminders.
 *
 * The API reads the clock itself, so ledgers are written relative to now: an invoice
 * `n` days ago has a clock `n` days back. With the default settings (7 agreed days,
 * reminders on days 8, 15, 19, 23, 27, 31, Warning from day 21, Needs a visit from
 * day 32) 3 days ago is not due, 10 is Late, 22 to 28 is Warning and 40 needs a visit.
 */
const DAY_MS = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);
/** The shop-local calendar date, as the app keys it. */
const dateKey = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(date);
const keyPlus = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

interface RowBody {
  partyId: string;
  name: string;
  balance: string;
  recovery: {
    status: string;
    overdueAmount: string;
    dueDate: string | null;
    daysLate: number;
    paused: boolean;
  } | null;
}

suite('recovery status in the API', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let creditsOnlyCookies: string[];
  let actorId: string;
  let typeId: string;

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
    actorId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    const role = await prisma.role.create({
      data: { slug: 'credits-only', name: 'credits-only', permissions: { create: [{ permission: PERMISSIONS.CREDITS_VIEW }] } },
    });
    creditsOnlyCookies = await signIn(app, await createTestUser({ roleId: role.id }));
    typeId = (await createCustomerTypeRecord()).id;
  });

  const customer = async (name: string, extra: { paused?: boolean; resumedAt?: Date } = {}) =>
    (
      await prisma.customer.create({
        data: {
          name,
          typeId,
          code: customerCodeFixture(),
          remindersPaused: extra.paused ?? false,
          remindersResumedAt: extra.resumedAt ?? null,
        },
        select: { id: true },
      })
    ).id;

  const entry = async (customerId: string, when: Date, type: LedgerEntryType, amount: string) => {
    await prisma.customerTransaction.create({ data: { customerId, type, amount, createdById: actorId, createdAt: when } });
  };

  /** A customer who was invoiced `days` days ago and has paid nothing. */
  const owing = async (name: string, days: number, amount: string, extra: { paused?: boolean; resumedAt?: Date } = {}) => {
    const id = await customer(name, extra);
    await entry(id, daysAgo(days), LedgerEntryType.INVOICE, amount);
    return id;
  };

  const credits = async (query = '', cookies = adminCookies) =>
    (await request(app).get(`/api/credits/customers${query}`).set('Cookie', cookies).expect(200)).body as {
      data: RowBody[];
      meta: { total: number; page: number; pageCount: number; summary: { partiesOwing: number; totalOutstanding: string } };
    };

  const names = (rows: RowBody[]) => rows.map((row) => row.name);

  const ledger = async (id: string) =>
    (await request(app).get(`/api/credits/customers/${id}/ledger`).set('Cookie', adminCookies).expect(200)).body.data;

  describe('the Credits list', () => {
    it('adds overdue, due date, days late and status to each customer row', async () => {
      await owing('Late Ali', 10, '1000');
      await owing('Fresh Bilal', 3, '400');
      const settled = await customer('Settled Chand');
      await entry(settled, daysAgo(12), LedgerEntryType.INVOICE, '300');
      await entry(settled, daysAgo(11), LedgerEntryType.PAYMENT, '-300');

      const { data } = await credits('?balance=all');
      const byName = new Map(data.map((row) => [row.name, row]));

      expect(byName.get('Late Ali')?.recovery).toEqual({
        status: 'LATE',
        overdueAmount: '1000.00',
        dueDate: keyPlus(dateKey(daysAgo(10)), 7),
        daysLate: 3,
        paused: false,
      });
      expect(byName.get('Fresh Bilal')?.recovery).toEqual({
        status: 'NOT_DUE',
        overdueAmount: '0.00',
        dueDate: keyPlus(dateKey(daysAgo(3)), 7),
        daysLate: 0,
        paused: false,
      });
      expect(byName.get('Settled Chand')?.recovery).toEqual({
        status: 'CLEAR',
        overdueAmount: '0.00',
        dueDate: null,
        daysLate: 0,
        paused: false,
      });
    });

    it('filters by recovery status and keeps the total and pagination right', async () => {
      await owing('Warn 22', 22, '100');
      await owing('Warn 25', 25, '100');
      await owing('Warn 28', 28, '100');
      await owing('Late 10', 10, '5000');
      await owing('Visit 40', 40, '100');
      await refreshRecoveryCache();

      const first = await credits('?recovery=warning&pageSize=1&page=1');
      expect(first.meta).toMatchObject({ total: 3, page: 1, pageCount: 3 });
      expect(first.data).toHaveLength(1);
      // The summary describes the whole book, not the filter.
      expect(first.meta.summary).toMatchObject({ partiesOwing: 5, totalOutstanding: '5400' });

      const all = await credits('?recovery=warning&pageSize=2');
      expect(names(all.data)).toHaveLength(2);
      const rest = await credits('?recovery=warning&pageSize=2&page=2');
      expect(rest.data).toHaveLength(1);
      expect([...names(all.data), ...names(rest.data)].sort()).toEqual(['Warn 22', 'Warn 25', 'Warn 28']);
      for (const row of [...all.data, ...rest.data]) expect(row.recovery?.status).toBe('WARNING');

      expect(names((await credits('?recovery=late')).data)).toEqual(['Late 10']);
      expect(names((await credits('?recovery=needs_visit')).data)).toEqual(['Visit 40']);
    });

    it('filters paused customers', async () => {
      await owing('Paused Dawood', 10, '700', { paused: true });
      await owing('Active Ejaz', 10, '800');

      // Paused is read from the customer, so it needs no cache refresh.
      const { data, meta } = await credits('?recovery=paused');
      expect(names(data)).toEqual(['Paused Dawood']);
      expect(data[0]?.recovery).toMatchObject({ status: 'LATE', paused: true });
      expect(meta.total).toBe(1);
    });

    it('sorts by days late, most first, ties by balance', async () => {
      await owing('A late 10 owes 500', 10, '500');
      await owing('B visit 40 owes 100', 40, '100');
      await owing('C late 10 owes 900', 10, '900');
      await owing('D warn 25 owes 50', 25, '50');
      const settled = await customer('E settled');
      await entry(settled, daysAgo(30), LedgerEntryType.INVOICE, '200');
      await entry(settled, daysAgo(29), LedgerEntryType.PAYMENT, '-200');
      await refreshRecoveryCache();

      // A customer with no cache row still appears, after everyone who is late.
      const { data } = await credits('?sort=daysLate&balance=all');
      expect(names(data)).toEqual(['B visit 40 owes 100', 'D warn 25 owes 50', 'C late 10 owes 900', 'A late 10 owes 500', 'E settled']);

      const owingOnly = await credits('?sort=daysLate&pageSize=2&page=2');
      expect(names(owingOnly.data)).toEqual(['C late 10 owes 900', 'A late 10 owes 500']);
      expect(owingOnly.meta.total).toBe(4);
    });

    it('shows live figures on the rows a stale cache chose', async () => {
      const id = await owing('Paid since', 10, '600');
      await owing('Still late', 12, '100');
      await refreshRecoveryCache();
      await entry(id, new Date(), LedgerEntryType.PAYMENT, '-600');

      const { data } = await credits('?recovery=late&balance=all');
      const paid = data.find((row) => row.name === 'Paid since');
      expect(paid).toMatchObject({ balance: '0', recovery: { status: 'CLEAR', overdueAmount: '0.00' } });
      expect(data.find((row) => row.name === 'Still late')?.recovery?.status).toBe('LATE');
    });

    it('leaves supplier rows with recovery null, and ignores the recovery filter and sort', async () => {
      const supplier = await prisma.supplier.create({ data: { companyName: 'Rice Mills Ltd' } });
      await prisma.supplierTransaction.create({
        data: { supplierId: supplier.id, type: LedgerEntryType.ADJUSTMENT, amount: '900', createdById: actorId, createdAt: daysAgo(30) },
      });

      const response = await request(app)
        .get('/api/credits/suppliers?recovery=late&sort=daysLate')
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0]).toMatchObject({ name: 'Rice Mills Ltd', balance: '900', recovery: null });
    });

    it('refuses an unknown recovery filter or sort', async () => {
      await request(app).get('/api/credits/customers?recovery=ancient').set('Cookie', adminCookies).expect(422);
      await request(app).get('/api/credits/customers?sort=name').set('Cookie', adminCookies).expect(422);
    });
  });

  describe('the customer ledger', () => {
    it('puts the recovery detail on a customer ledger, with the next reminder', async () => {
      // 16 days: reminder 1 (day 8) and reminder 2 (day 15) have both fallen due.
      const id = await owing('Fahad', 16, '1000');
      const clockDate = dateKey(daysAgo(16));
      const today = dateKey(new Date());
      const queue = (dedupeKey: string) =>
        prisma.whatsAppMessage.create({ data: { toPhone: '+923001234567', status: 'SENT', dedupeKey } });

      const base = {
        status: 'LATE',
        overdueAmount: '1000.00',
        dueDate: keyPlus(clockDate, 7),
        daysLate: 9,
        paused: false,
        clockDate,
        maxReminders: 6,
      };
      expect((await ledger(id)).recovery).toEqual({ ...base, nextReminder: { step: 2, date: today } });

      // Step 2 is due and not yet queued; an `r…` key belongs to a resumed ladder and does not count.
      await queue(`ladder:${id}:${clockDate}:1`);
      await queue(`ladder:${id}:${clockDate}:r${today}:2`);
      expect((await ledger(id)).recovery.nextReminder).toEqual({ step: 2, date: today });

      // With step 2 queued the next one waits for its own date: day 19.
      await queue(`ladder:${id}:${clockDate}:2`);
      expect((await ledger(id)).recovery.nextReminder).toEqual({ step: 3, date: keyPlus(clockDate, 19) });
    });

    it('reads only the resumed ladder\'s keys once a customer has been resumed', async () => {
      const resumedAt = new Date();
      const id = await owing('Gulzar', 40, '1000', { resumedAt });
      const clockDate = dateKey(daysAgo(40));
      const today = dateKey(resumedAt);
      const queue = (dedupeKey: string) =>
        prisma.whatsAppMessage.create({ data: { toPhone: '+923001234567', status: 'SENT', dedupeKey } });

      // The old main ladder's keys are ignored: the resumed ladder starts again at step 1.
      await queue(`ladder:${id}:${clockDate}:1`);
      const resumed = (await ledger(id)).recovery;
      expect(resumed).toMatchObject({ status: 'WARNING', nextReminder: { step: 1, date: today } });

      await queue(`ladder:${id}:${clockDate}:r${today}:1`);
      expect((await ledger(id)).recovery.nextReminder).toEqual({ step: 2, date: keyPlus(today, 4) });
    });

    it('has no next reminder for a paused, clear or not-yet-due customer', async () => {
      const paused = await owing('Paused', 16, '1000', { paused: true });
      expect((await ledger(paused)).recovery).toMatchObject({ status: 'LATE', paused: true, nextReminder: null });

      const fresh = await owing('Fresh', 2, '1000');
      expect((await ledger(fresh)).recovery).toMatchObject({ status: 'NOT_DUE', nextReminder: null });

      const clear = await customer('Clear');
      expect((await ledger(clear)).recovery).toMatchObject({
        status: 'CLEAR',
        clockDate: null,
        dueDate: null,
        nextReminder: null,
        maxReminders: 6,
      });
    });

    it('leaves a supplier ledger without recovery', async () => {
      const supplier = await prisma.supplier.create({ data: { companyName: 'Rice Mills Ltd' } });
      const response = await request(app)
        .get(`/api/credits/suppliers/${supplier.id}/ledger`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.data.recovery).toBeNull();
    });
  });

  describe('pausing and resuming reminders', () => {
    const post = (id: string, action: 'pause' | 'resume', cookies = adminCookies) =>
      request(app).post(`/api/customers/${id}/reminders/${action}`).set('Cookie', cookies);

    it('pauses and resumes; resuming a Needs-a-visit customer sets remindersResumedAt', async () => {
      const late = await owing('Late', 10, '1000');

      const paused = await post(late, 'pause').expect(200);
      expect(paused.body.data).toEqual({ remindersPaused: true, remindersResumedAt: null });
      // The cache was refreshed for this customer without a full rebuild.
      expect(await prisma.customerRecoveryCache.findUnique({ where: { customerId: late } })).toMatchObject({ status: 'LATE' });

      const resumed = await post(late, 'resume').expect(200);
      expect(resumed.body.data).toEqual({ remindersPaused: false, remindersResumedAt: null });
      expect(await prisma.customer.findUniqueOrThrow({ where: { id: late } })).toMatchObject({
        remindersPaused: false,
        remindersResumedAt: null,
      });

      // Any other state leaves remindersResumedAt alone.
      const fresh = await owing('Fresh', 2, '100');
      expect((await post(fresh, 'pause').expect(200)).body.data.remindersResumedAt).toBeNull();
      expect((await post(fresh, 'resume').expect(200)).body.data).toEqual({ remindersPaused: false, remindersResumedAt: null });

      // Needs a visit: resuming starts a fresh ladder from today.
      const visit = await owing('Visit', 40, '1000');
      await refreshRecoveryCache();
      expect(await prisma.customerRecoveryCache.findUnique({ where: { customerId: visit } })).toMatchObject({ status: 'NEEDS_VISIT' });
      await post(visit, 'pause').expect(200);
      const before = Date.now();
      const back = await post(visit, 'resume').expect(200);
      expect(back.body.data.remindersPaused).toBe(false);
      const resumedAt = Date.parse(back.body.data.remindersResumedAt as string);
      expect(resumedAt).toBeGreaterThanOrEqual(before - 1000);
      expect(resumedAt).toBeLessThanOrEqual(Date.now());
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: visit } })).remindersResumedAt).not.toBeNull();

      // The ladder, and the cache, now read it as Warning on a resumed ladder.
      expect((await ledger(visit)).recovery).toMatchObject({ status: 'WARNING', paused: false });
      expect(await prisma.customerRecoveryCache.findUnique({ where: { customerId: visit } })).toMatchObject({ status: 'WARNING' });
    });

    it('answers 404 for a customer that does not exist', async () => {
      await post('6f0d1f0e-6f0d-4f0d-8f0d-6f0d1f0e6f0d', 'pause').expect(404);
      await post('6f0d1f0e-6f0d-4f0d-8f0d-6f0d1f0e6f0d', 'resume').expect(404);
    });

    it('refuses pause/resume without customers.manage', async () => {
      const id = await owing('Late', 10, '1000');
      await post(id, 'pause', creditsOnlyCookies).expect(403);
      await post(id, 'resume', creditsOnlyCookies).expect(403);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id } })).remindersPaused).toBe(false);
    });
  });

  describe('addressAs on the customer', () => {
    it('saves addressAs and refuses more than 60 characters', async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Haji Sahib', typeId, addressAs: '  Haji Sahib  ' })
        .expect(201);
      expect(created.body.data).toMatchObject({
        addressAs: 'Haji Sahib',
        remindersPaused: false,
        remindersResumedAt: null,
      });

      const id = created.body.data.id as string;
      const updated = await request(app).patch(`/api/customers/${id}`).set('Cookie', staffCookies).send({ addressAs: 'Chacha' }).expect(200);
      expect(updated.body.data.addressAs).toBe('Chacha');
      expect((await request(app).get(`/api/customers/${id}`).set('Cookie', staffCookies).expect(200)).body.data.addressAs).toBe('Chacha');

      const tooLong = await request(app)
        .patch(`/api/customers/${id}`)
        .set('Cookie', staffCookies)
        .send({ addressAs: 'x'.repeat(61) })
        .expect(422);
      expect(tooLong.body.error.details.fieldErrors.addressAs).toEqual(['Bulane ka naam must be 60 characters or fewer.']);
      await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Too Long', typeId, addressAs: 'x'.repeat(61) })
        .expect(422);

      const cleared = await request(app).patch(`/api/customers/${id}`).set('Cookie', staffCookies).send({ addressAs: '' }).expect(200);
      expect(cleared.body.data.addressAs).toBeNull();
    });
  });

  describe('the attention count', () => {
    const cacheRow = (customerId: string, status: string) =>
      prisma.customerRecoveryCache.create({
        data: {
          customerId,
          status,
          overdueAmount: '100',
          balance: '100',
          clockDate: new Date('2026-11-01T00:00:00.000Z'),
          dueDate: new Date('2026-10-01T00:00:00.000Z'),
          daysLate: 31,
          refreshedAt: new Date(),
        },
      });

    it('counts customers who need a visit or a warning, not those merely late', async () => {
      await cacheRow(await customer('Late Larry'), 'LATE');
      await cacheRow(await customer('Warned Waqas'), 'WARNING');
      await cacheRow(await customer('Visit Vaqar'), 'NEEDS_VISIT');

      const response = await request(app).get('/api/recovery/attention').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toEqual({ count: 2 });
    });

    it('requires a session', async () => {
      await request(app).get('/api/recovery/attention').expect(401);
    });
  });
});
