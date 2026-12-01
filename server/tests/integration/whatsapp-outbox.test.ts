import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { whatsapp } from '../../src/modules/whatsapp/connection.js';
import { cancelMessage, enqueue, listMessages, prismaOutbox, retryMessage } from '../../src/modules/whatsapp/outbox.js';
import { POLICY } from '../../src/modules/whatsapp/policy.js';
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

const NOW = new Date('2026-10-14T07:00:00Z');
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);

async function clean(): Promise<void> {
  await prisma.whatsAppMessage.deleteMany({});
  await prisma.whatsAppNumber.deleteMany({});
}

/** Inserts a message in an exact state, bypassing `enqueue`, to set up a scenario. */
async function insert(overrides: Partial<Parameters<typeof prisma.whatsAppMessage.create>[0]['data']> = {}) {
  return prisma.whatsAppMessage.create({
    data: { toPhone: '0300-1234567', body: 'hello', nextAttemptAt: minutes(-1), ...overrides },
  });
}

/**
 * The outbox against a real database: how messages are queued, claimed in order,
 * recorded, recovered and withdrawn. The worker's decisions are tested without a
 * database; what this checks is that the table does what the worker relies on.
 */
suite('WhatsApp outbox: queuing', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  it('queues a message as waiting, remembering who asked and the number as typed', async () => {
    const { message, created } = await enqueue({
      toPhone: '  0300-1234567 ',
      body: 'Your order is ready',
      recipientName: ' Ali Traders ',
      createdBy: { id: '11111111-1111-4111-8111-111111111111', name: 'Owner' },
    });

    expect(created).toBe(true);
    expect(message).toMatchObject({
      status: 'QUEUED',
      kind: 'TEXT',
      toPhone: '0300-1234567',
      recipientName: 'Ali Traders',
      body: 'Your order is ready',
      attempts: 0,
      createdByName: 'Owner',
    });
  });

  it('refuses a number that could never be sent to, while the person is still there to fix it', async () => {
    await expect(enqueue({ toPhone: '042 35123456', body: 'hi' })).rejects.toMatchObject({
      status: 422,
      message: expect.stringMatching(/landline/i),
    });
    expect(await prisma.whatsAppMessage.count()).toBe(0);
  });

  it('queues the same piece of work once, when it has a dedupe key', async () => {
    const first = await enqueue({ toPhone: '03001234567', body: 'a', dedupeKey: 'invoice:42' });
    const second = await enqueue({ toPhone: '03001234567', body: 'a', dedupeKey: 'invoice:42' });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.message.id).toBe(first.message.id);
    expect(await prisma.whatsAppMessage.count()).toBe(1);
  });

  it('queues the same text twice when there is no key — a person meant it', async () => {
    await enqueue({ toPhone: '03001234567', body: 'a' });
    await enqueue({ toPhone: '03001234567', body: 'a' });

    expect(await prisma.whatsAppMessage.count()).toBe(2);
  });

  it('does not let a duplicate that raced past the check create a second row', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => enqueue({ toPhone: '03001234567', body: 'a', dedupeKey: 'reminder:c1:2026-10' })),
    );

    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(results.map((result) => result.message.id)).size).toBe(1);
  });
});

suite('WhatsApp outbox: claiming', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  it('takes the message that has waited longest first', async () => {
    const later = await insert({ nextAttemptAt: minutes(-1), body: 'later' });
    const earlier = await insert({ nextAttemptAt: minutes(-30), body: 'earlier' });

    expect((await prismaOutbox.claim(NOW))?.id).toBe(earlier.id);
    expect((await prismaOutbox.claim(NOW))?.id).toBe(later.id);
    expect(await prismaOutbox.claim(NOW)).toBeNull();
  });

  it('breaks a tie by who asked first', async () => {
    const first = await insert({ nextAttemptAt: minutes(-5), createdAt: minutes(-20) });
    await insert({ nextAttemptAt: minutes(-5), createdAt: minutes(-10) });

    expect((await prismaOutbox.claim(NOW))?.id).toBe(first.id);
  });

  it('leaves alone a message that is not due yet', async () => {
    await insert({ nextAttemptAt: minutes(10) });

    expect(await prismaOutbox.claim(NOW)).toBeNull();
    expect((await prismaOutbox.claim(minutes(11)))?.status).toBe('SENDING');
  });

  it('marks it as being sent and counts the attempt', async () => {
    const queued = await insert();

    const claimed = await prismaOutbox.claim(NOW);

    expect(claimed).toMatchObject({ id: queued.id, status: 'SENDING', attempts: 1 });
    expect(claimed?.lockedAt).toEqual(NOW);
  });

  it('never hands the same message out twice', async () => {
    await insert();

    const claims = await Promise.all([prismaOutbox.claim(NOW), prismaOutbox.claim(NOW), prismaOutbox.claim(NOW)]);

    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('skips everything that is not waiting', async () => {
    for (const status of ['SENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED'] as const) await insert({ status });

    expect(await prismaOutbox.claim(NOW)).toBeNull();
  });

  it('does not claim a message that was cancelled a moment before', async () => {
    const queued = await insert();
    await cancelMessage(queued.id);

    expect(await prismaOutbox.claim(NOW)).toBeNull();
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe('CANCELLED');
  });
});

suite('WhatsApp outbox: recording what happened', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  const reload = (id: string) => prisma.whatsAppMessage.findUniqueOrThrow({ where: { id } });

  it('records a send with WhatsApp’s own ID and releases the claim', async () => {
    const claimed = (await insert().then(() => prismaOutbox.claim(NOW)))!;

    await prismaOutbox.markSent(claimed.id, '3EB0ABC', NOW);

    expect(await reload(claimed.id)).toMatchObject({ status: 'SENT', waMessageId: '3EB0ABC', sentAt: NOW, lockedAt: null, reason: null });
  });

  it('records why a message was skipped', async () => {
    const row = await insert();

    await prismaOutbox.markSkipped(row.id, 'This number is not on WhatsApp.');

    expect(await reload(row.id)).toMatchObject({ status: 'SKIPPED', reason: 'This number is not on WhatsApp.' });
  });

  it('puts a failed try back in the queue for later, keeping the count', async () => {
    await insert();
    const claimed = (await prismaOutbox.claim(NOW))!;

    await prismaOutbox.markRetry(claimed.id, 'WhatsApp was not connected. Trying again.', minutes(1));

    expect(await reload(claimed.id)).toMatchObject({ status: 'QUEUED', attempts: 1, lockedAt: null, nextAttemptAt: minutes(1) });
    expect(await prismaOutbox.claim(NOW)).toBeNull();
    expect((await prismaOutbox.claim(minutes(2)))?.attempts).toBe(2);
  });

  it('records a final failure', async () => {
    const row = await insert();

    await prismaOutbox.markFailed(row.id, 'WhatsApp could not send the message.');

    expect(await reload(row.id)).toMatchObject({ status: 'FAILED', reason: 'WhatsApp could not send the message.' });
  });

  it('counts only what was sent, and only inside the day asked about', async () => {
    const dayStart = new Date('2026-10-13T19:00:00Z');
    const dayEnd = new Date('2026-10-14T19:00:00Z');
    await insert({ status: 'SENT', sentAt: new Date('2026-10-14T05:00:00Z') });
    await insert({ status: 'SENT', sentAt: new Date('2026-10-14T18:59:00Z') });
    await insert({ status: 'SENT', sentAt: new Date('2026-10-13T18:59:00Z') }); // yesterday
    await insert({ status: 'SENT', sentAt: dayEnd }); // tomorrow's first instant
    await insert({ status: 'FAILED' });
    await insert({ status: 'QUEUED' });

    expect(await prismaOutbox.sentBetween(dayStart, dayEnd)).toBe(2);
  });
});

suite('WhatsApp outbox: recovering from a crash', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  it('fails — rather than resends — a message stuck mid-send for too long', async () => {
    const stuck = await insert({ status: 'SENDING', lockedAt: new Date(NOW.getTime() - POLICY.staleSendingMs - 1000) });

    expect(await prismaOutbox.failStale(NOW)).toBe(1);

    const row = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(row.status).toBe('FAILED');
    expect(row.reason).toMatch(/may or may not have reached/i);
    expect(await prismaOutbox.claim(NOW)).toBeNull();
  });

  it('leaves alone a send that is merely in progress', async () => {
    const live = await insert({ status: 'SENDING', lockedAt: new Date(NOW.getTime() - 30_000) });

    expect(await prismaOutbox.failStale(NOW)).toBe(0);
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: live.id } })).status).toBe('SENDING');
  });

  it('touches nothing else', async () => {
    await insert({ status: 'QUEUED' });
    await insert({ status: 'SENT', sentAt: NOW });

    expect(await prismaOutbox.failStale(NOW)).toBe(0);
  });
});

suite('WhatsApp outbox: remembered numbers and the shop’s zone', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(async () => {
    await clean();
    await prisma.business.deleteMany({});
  });
  afterAll(() => prisma.$disconnect());

  it('remembers an answer and updates it when asked again', async () => {
    await prismaOutbox.saveNumber('923001234567', false, null, NOW);
    expect(await prismaOutbox.getNumber('923001234567')).toMatchObject({ registered: false, jid: null, checkedAt: NOW });

    await prismaOutbox.saveNumber('923001234567', true, '923001234567@s.whatsapp.net', minutes(5));

    expect(await prismaOutbox.getNumber('923001234567')).toMatchObject({
      registered: true,
      jid: '923001234567@s.whatsapp.net',
      checkedAt: minutes(5),
    });
    expect(await prisma.whatsAppNumber.count()).toBe(1);
  });

  it('knows nothing about a number it has not seen', async () => {
    expect(await prismaOutbox.getNumber('923009999999')).toBeNull();
  });

  it('uses Karachi time until the shop says otherwise', async () => {
    expect(await prismaOutbox.timezone()).toBe('Asia/Karachi');
  });

  it('uses the shop’s own zone once it is set', async () => {
    await prisma.business.create({ data: { name: 'Naimat Traders', timezone: 'Asia/Dubai' } });

    expect(await prismaOutbox.timezone()).toBe('Asia/Dubai');
  });
});

suite('WhatsApp outbox: retrying and cancelling', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  it('gives a failed message a fresh run of tries', async () => {
    const failed = await insert({ status: 'FAILED', attempts: 3, reason: 'WhatsApp could not send the message.' });

    const retried = await retryMessage(failed.id, NOW);

    expect(retried).toMatchObject({ status: 'QUEUED', attempts: 0, reason: null, nextAttemptAt: NOW });
  });

  it('forgets a stale “not on WhatsApp” answer when retrying a skipped message', async () => {
    const skipped = await insert({ status: 'SKIPPED', reason: 'This number is not on WhatsApp.' });
    await prismaOutbox.saveNumber('923001234567', false, null, NOW);

    await retryMessage(skipped.id, NOW);

    expect(await prismaOutbox.getNumber('923001234567')).toBeNull();
  });

  it('refuses to retry what has been sent, is waiting, or is in flight', async () => {
    for (const status of ['SENT', 'QUEUED', 'SENDING', 'CANCELLED'] as const) {
      const row = await insert({ status });
      await expect(retryMessage(row.id)).rejects.toMatchObject({ status: 422 });
    }
  });

  it('says so when the message is not there', async () => {
    await expect(retryMessage('99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({ status: 404 });
    await expect(cancelMessage('99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({ status: 404 });
  });

  it('withdraws a waiting message', async () => {
    const queued = await insert();

    const cancelled = await cancelMessage(queued.id);

    expect(cancelled).toMatchObject({ status: 'CANCELLED', reason: 'Cancelled before it was sent.' });
  });

  it('cannot withdraw a message that has already gone or is going', async () => {
    for (const status of ['SENT', 'SENDING', 'FAILED'] as const) {
      const row = await insert({ status });
      await expect(cancelMessage(row.id)).rejects.toMatchObject({ status: 422 });
    }
  });
});

suite('WhatsApp outbox: the delivery log', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(clean);
  afterAll(() => prisma.$disconnect());

  const query = { status: 'all' as const, search: '', page: 1, pageSize: 25 };

  it('lists newest first, with a total', async () => {
    await insert({ body: 'old', createdAt: minutes(-60) });
    await insert({ body: 'new', createdAt: minutes(-1) });

    const { rows, total } = await listMessages(query);

    expect(rows.map((row) => row.body)).toEqual(['new', 'old']);
    expect(total).toBe(2);
  });

  it('filters by status', async () => {
    await insert({ status: 'SENT', sentAt: NOW });
    await insert({ status: 'FAILED' });
    await insert({ status: 'FAILED' });

    const { rows, total } = await listMessages({ ...query, status: 'FAILED' });

    expect(total).toBe(2);
    expect(rows.every((row) => row.status === 'FAILED')).toBe(true);
  });

  it('searches the name, the number and the text, ignoring case', async () => {
    await insert({ recipientName: 'Ali Traders', toPhone: '0300-1111111', body: 'one' });
    await insert({ recipientName: 'Bilal Store', toPhone: '0321-2222222', body: 'Statement attached' });

    expect((await listMessages({ ...query, search: 'ALI' })).total).toBe(1);
    expect((await listMessages({ ...query, search: '2222222' })).total).toBe(1);
    expect((await listMessages({ ...query, search: 'statement' })).total).toBe(1);
    expect((await listMessages({ ...query, search: 'nobody' })).total).toBe(0);
  });

  it('pages', async () => {
    for (let i = 0; i < 5; i += 1) await insert({ body: `m${i}`, createdAt: minutes(-i) });

    const second = await listMessages({ ...query, page: 2, pageSize: 2 });

    expect(second.rows.map((row) => row.body)).toEqual(['m2', 'm3']);
    expect(second.total).toBe(5);
  });
});

suite('WhatsApp outbox: the routes', () => {
  let app: Express;
  let adminCookies: string[];
  let senderCookies: string[];
  let managerCookies: string[];
  let staffCookies: string[];
  let customerId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await clean();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const sender = await prisma.role.create({
      data: { slug: 'sender', name: 'Sender', permissions: { create: [{ permission: PERMISSIONS.WHATSAPP_SEND }] } },
    });
    senderCookies = await signIn(app, await createTestUser({ roleId: sender.id }));
    const manager = await prisma.role.create({
      data: { slug: 'link-only', name: 'Link only', permissions: { create: [{ permission: PERMISSIONS.WHATSAPP_MANAGE }] } },
    });
    managerCookies = await signIn(app, await createTestUser({ roleId: manager.id }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { name: 'Ali Traders', typeId, code: customerCodeFixture() } })).id;
  });

  const switchedOn = () =>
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

  it('requires sign-in and the right permission for every route', async () => {
    const id = '99999999-9999-4999-8999-999999999999';
    for (const [method, path] of [
      ['get', '/api/whatsapp/messages'],
      ['get', '/api/whatsapp/messages/summary'],
      ['post', '/api/whatsapp/messages'],
      ['post', `/api/whatsapp/messages/${id}/retry`],
      ['post', `/api/whatsapp/messages/${id}/cancel`],
    ] as const) {
      await request(app)[method](path).expect(401);
      await request(app)[method](path).set('Cookie', staffCookies).expect(403);
      // Linking the number is not the same as being trusted to message customers.
      await request(app)[method](path).set('Cookie', managerCookies).expect(403);
    }
  });

  it('refuses to queue anything while WhatsApp is switched off', async () => {
    const response = await request(app)
      .post('/api/whatsapp/messages')
      .set('Cookie', adminCookies)
      .send({ phone: '0300-1234567', body: 'Hello' })
      .expect(409);

    expect(response.body.error.message).toMatch(/switched off/i);
    expect(await prisma.whatsAppMessage.count()).toBe(0);
  });

  it('queues a typed message for a number, in the sender’s name', async () => {
    switchedOn();

    const response = await request(app)
      .post('/api/whatsapp/messages')
      .set('Cookie', senderCookies)
      .send({ phone: '0300-1234567', body: '  Your order is ready  ', recipientName: 'Walk-in' })
      .expect(201);

    expect(response.body.data).toMatchObject({
      status: 'QUEUED',
      phone: '+92 300 1234567',
      body: 'Your order is ready',
      recipientName: 'Walk-in',
      attempts: 0,
    });
    expect(response.body.data.createdByName).toBeTruthy();
    expect(await prisma.whatsAppMessage.count()).toBe(1);
  });

  it('takes the recipient’s name from the customer, not from the request', async () => {
    switchedOn();

    const response = await request(app)
      .post('/api/whatsapp/messages')
      .set('Cookie', adminCookies)
      .send({ phone: '0300-1234567', body: 'Hello', customerId, recipientName: 'Someone Else' })
      .expect(201);

    expect(response.body.data).toMatchObject({ recipientName: 'Ali Traders', customerId });
  });

  it('rejects an unknown customer, a bad number, and an empty or oversized message', async () => {
    switchedOn();
    const post = (body: object) => request(app).post('/api/whatsapp/messages').set('Cookie', adminCookies).send(body);

    await post({ phone: '0300-1234567', body: 'Hi', customerId: '99999999-9999-4999-8999-999999999999' }).expect(404);
    const landline = await post({ phone: '042 35123456', body: 'Hi' }).expect(422);
    expect(landline.body.error.message).toMatch(/landline/i);
    // In the shape the forms read, so the message lands beside the phone box.
    expect(landline.body.error.details.fieldErrors.phone[0]).toMatch(/landline/i);
    await post({ phone: '0300-1234567', body: '   ' }).expect(422);
    await post({ phone: '0300-1234567', body: 'x'.repeat(1001) }).expect(422);
    await post({ body: 'Hi' }).expect(422);
    expect(await prisma.whatsAppMessage.count()).toBe(0);
  });

  it('lists the log with filters, for anyone who may send', async () => {
    await insert({ status: 'SENT', sentAt: NOW, body: 'a', recipientName: 'Ali Traders' });
    await insert({ status: 'FAILED', body: 'b', reason: 'WhatsApp could not send the message.' });

    const all = await request(app).get('/api/whatsapp/messages').set('Cookie', senderCookies).expect(200);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta).toMatchObject({ total: 2, page: 1 });

    const failed = await request(app).get('/api/whatsapp/messages?status=FAILED').set('Cookie', senderCookies).expect(200);
    expect(failed.body.data).toHaveLength(1);
    expect(failed.body.data[0]).toMatchObject({ status: 'FAILED', reason: 'WhatsApp could not send the message.' });

    await request(app).get('/api/whatsapp/messages?status=NONSENSE').set('Cookie', senderCookies).expect(422);
  });

  it('summarises today against the cap, and says whether the window is open', async () => {
    await insert({ status: 'SENT', sentAt: new Date() });
    await insert({ status: 'QUEUED' });
    await insert({ status: 'FAILED' });

    const response = await request(app).get('/api/whatsapp/messages/summary').set('Cookie', senderCookies).expect(200);

    expect(response.body.data).toMatchObject({
      sentToday: 1,
      queued: 1,
      failed: 1,
      dailyCap: POLICY.dailyCap,
      windowStartHour: 9,
      windowEndHour: 20,
      timezone: 'Asia/Karachi',
    });
    expect(typeof response.body.data.windowOpen).toBe('boolean');
    // A closed window says when it opens; an open one has nothing to say.
    expect(response.body.data.nextWindowOpensAt === null).toBe(response.body.data.windowOpen);
  });

  it('retries a failed message and cancels a waiting one', async () => {
    const failed = await insert({ status: 'FAILED', attempts: 3, reason: 'x' });
    const waiting = await insert({ status: 'QUEUED' });

    const retried = await request(app).post(`/api/whatsapp/messages/${failed.id}/retry`).set('Cookie', senderCookies).expect(200);
    expect(retried.body.data).toMatchObject({ status: 'QUEUED', attempts: 0, reason: null });

    const cancelled = await request(app).post(`/api/whatsapp/messages/${waiting.id}/cancel`).set('Cookie', senderCookies).expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    await request(app).post(`/api/whatsapp/messages/${waiting.id}/retry`).set('Cookie', senderCookies).expect(422);
    await request(app).post('/api/whatsapp/messages/not-a-uuid/cancel').set('Cookie', senderCookies).expect(422);
  });
});
