import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { addDaysToKey } from '../../src/modules/recovery/status.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { localDateKey } from '../../src/utils/date-range.js';
import { invoiceMessage } from '../../src/modules/whatsapp/templates.js';
import { whatsapp } from '../../src/modules/whatsapp/connection.js';
import { renderOutgoing } from '../../src/modules/whatsapp/render.js';
import type { Message } from '../../src/modules/whatsapp/outbox.js';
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
 * Sending an invoice, a statement and a reminder.
 *
 * Two halves. What is *built* at the moment of sending (`renderOutgoing`) is checked
 * against a real shop's records: a genuine PDF, the right words, the balance now and
 * not when it was queued. What is *queued* by the buttons is checked through the
 * routes: who may, to which number, and that pressing twice sends once.
 */
suite('WhatsApp documents', () => {
  let app: Express;
  let adminId: string;
  let adminCookies: string[];
  let senderOnlyCookies: string[];
  let salesCookies: string[];
  let staffCookies: string[];
  let customerId: string;
  let noPhoneCustomerId: string;
  let invoiceId: string;
  let invoiceNumber: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.whatsAppMessage.deleteMany({});
    await prisma.whatsAppNumber.deleteMany({});
    // Wording reads the language and sender from here; another suite may have left a row.
    await prisma.whatsAppSettings.deleteMany({});
    // The caption's due date reads the agreed days from here.
    await prisma.recoverySettings.deleteMany({});
    await createBusinessRecord();

    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const grant = (slug: string, permissions: string[]) =>
      prisma.role.create({ data: { slug, name: slug, permissions: { create: permissions.map((permission) => ({ permission })) } } });
    // May send, but not see invoices or ledgers.
    senderOnlyCookies = await signIn(app, await createTestUser({ roleId: (await grant('sender-only', [PERMISSIONS.WHATSAPP_SEND])).id }));
    // May send, and see both.
    salesCookies = await signIn(
      app,
      await createTestUser({
        roleId: (await grant('sales', [PERMISSIONS.WHATSAPP_SEND, PERMISSIONS.INVOICES_VIEW, PERMISSIONS.CREDITS_VIEW])).id,
      }),
    );

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId, phone: '0300-1234567' } })
    ).id;
    noPhoneCustomerId = (
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'No Phone Store', typeId } })
    ).id;

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
      .expect(201);

    // 4 × 150 = 600, 200 paid, so 400 on credit.
    const created = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({ customerId, items: [{ productId: riceId, quantity: '4', unitPrice: '150' }], paidAmount: '200' })
      .expect(201);
    invoiceId = created.body.data.invoice.id;
    invoiceNumber = created.body.data.invoice.invoiceNumber;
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

  /** A queued row as the worker would hold it. */
  const row = async (overrides: Record<string, unknown>): Promise<Message> =>
    prisma.whatsAppMessage.create({
      data: { toPhone: '0300-1234567', recipientName: 'Ali Traders', customerId, ...overrides },
    });

  describe('what is built at the moment of sending', () => {
    it('makes the invoice a real PDF, named and captioned for the customer', async () => {
      const out = await renderOutgoing(await row({ kind: 'INVOICE', invoiceId }));

      expect(out.type).toBe('document');
      if (out.type !== 'document') return;
      expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(out.buffer.length).toBeGreaterThan(1000);
      expect(out.fileName).toMatch(/^invoice-.*\.pdf$/);
      // 600 for the invoice, 200 paid: 400 is what is owed, due the invoice date plus the 7 agreed days.
      // The wording is pinned in the templates' own tests; this is about what reaches it.
      const { date, invoiceNumber } = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: { date: true, invoiceNumber: true },
      });
      const dueDate = addDaysToKey(localDateKey(date, 'Asia/Karachi'), 7);
      const shopSigned = { language: 'ROMAN_URDU', sender: null, shop: 'Naimat Traders', currency: 'PKR' } as const;
      expect(out.caption).toBe(
        invoiceMessage({ invoiceNumber, total: '600', paid: '200', balance: '400', dueDate }, shopSigned, 0).text,
      );
    });

    it('does not send an invoice that has been cancelled since it was queued', async () => {
      const queued = await row({ kind: 'INVOICE', invoiceId });
      await request(app).post(`/api/invoices/${invoiceId}/cancel`).set('Cookie', adminCookies).send({}).expect(200);

      expect(await renderOutgoing(queued)).toMatchObject({ type: 'skip', reason: expect.stringMatching(/not a posted sale/i) });
    });

    it('skips an invoice that is missing or was never named', async () => {
      const queued = await row({ kind: 'INVOICE', invoiceId });

      // Never named, or its link cleared when the invoice was removed.
      expect(await renderOutgoing({ ...queued, invoiceId: null })).toMatchObject({ type: 'skip' });
      // Named, but not there.
      expect(await renderOutgoing({ ...queued, invoiceId: '99999999-9999-4999-8999-999999999999' })).toMatchObject({
        type: 'skip',
        reason: expect.stringMatching(/no longer exists/i),
      });
    });

    it('makes the statement a PDF with the balance now', async () => {
      const out = await renderOutgoing(await row({ kind: 'STATEMENT' }));

      expect(out.type).toBe('document');
      if (out.type !== 'document') return;
      expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(out.fileName).toMatch(/\.pdf$/);
      // The statement caption keeps its own Roman Urdu wording; the recovery spec does not change it.
      expect(out.caption).toBe('Naimat Traders ka account statement\nMuddat: All activity\nBaqaya raqam: PKR 400.00');
    });

    it('limits a statement to the dates it was queued with', async () => {
      const out = await renderOutgoing(await row({ kind: 'STATEMENT', rangeFrom: '2020-01-01', rangeTo: '2020-01-31' }));

      expect(out.type).toBe('document');
      if (out.type !== 'document') return;
      expect(out.caption).toContain('Muddat: 01 Jan 2020');
      // A past period says what it covered, but the balance is always today’s.
      expect(out.caption).toContain('Baqaya raqam: PKR 400.00');
    });

    it('words the reminder with the shop and the balance, and not the customer’s name', async () => {
      const out = await renderOutgoing(await row({ kind: 'REMINDER' }));

      expect(out.type).toBe('text');
      if (out.type !== 'text') return;
      expect(out.text).not.toContain('Ali Traders');
      expect(out.text).toContain('Naimat Traders');
      expect(out.text).toContain('Rs 400');
    });

    it('reads the balance when it is sent, so a payment made while it waited cancels the reminder', async () => {
      const queued = await row({ kind: 'REMINDER' });
      await prisma.customerTransaction.create({
        data: { customerId, type: 'PAYMENT', amount: '-400', createdById: adminId },
      });

      expect(await renderOutgoing(queued)).toMatchObject({
        type: 'skip',
        reason: 'The customer has no balance to remind about.',
      });
    });

    it('never reminds a customer who owes nothing', async () => {
      const clear = await row({ kind: 'REMINDER', customerId: noPhoneCustomerId, toPhone: '0301-1111111' });

      expect(await renderOutgoing(clear)).toMatchObject({ type: 'skip' });
    });

    it('sends typed text as it was typed, and nothing for an empty one', async () => {
      expect(await renderOutgoing(await row({ kind: 'TEXT', body: 'Hello' }))).toEqual({ type: 'text', text: 'Hello' });
      expect(await renderOutgoing(await row({ kind: 'TEXT', body: '  ' }))).toMatchObject({ type: 'skip' });
    });

    it('keeps nothing: building a document writes no row but the message itself', async () => {
      const before = await prisma.whatsAppMessage.count();
      await renderOutgoing(await row({ kind: 'INVOICE', invoiceId }));
      expect(await prisma.whatsAppMessage.count()).toBe(before + 1);
    });
  });

  describe('POST /api/whatsapp/invoices/:id/send', () => {
    const send = (cookies: string[], body: object = {}, id = invoiceId) =>
      request(app).post(`/api/whatsapp/invoices/${id}/send`).set('Cookie', cookies).send(body);

    it('queues the invoice for the customer’s own number', async () => {
      on();

      const response = await send(salesCookies).expect(201);

      expect(response.body.data).toMatchObject({
        kind: 'INVOICE',
        status: 'QUEUED',
        summary: `Invoice ${invoiceNumber}`,
        recipientName: 'Ali Traders',
        phone: '+92 300 1234567',
        alreadyQueued: false,
      });
      expect(await prisma.whatsAppMessage.count()).toBe(1);
    });

    it('sends to a different number when one is typed', async () => {
      on();

      const response = await send(salesCookies, { phone: '0345 7654321' }).expect(201);

      expect(response.body.data.phone).toBe('+92 345 7654321');
    });

    it('queues the same invoice once when pressed twice', async () => {
      on();

      const first = await send(salesCookies).expect(201);
      const second = await send(adminCookies).expect(200);

      expect(second.body.data).toMatchObject({ id: first.body.data.id, alreadyQueued: true });
      expect(await prisma.whatsAppMessage.count()).toBe(1);
    });

    it('allows sending it again once the first has gone', async () => {
      on();
      const first = await send(salesCookies).expect(201);
      await prisma.whatsAppMessage.update({ where: { id: first.body.data.id }, data: { status: 'SENT', sentAt: new Date() } });

      await send(salesCookies).expect(201);

      expect(await prisma.whatsAppMessage.count()).toBe(2);
    });

    it('refuses an invoice that is not a posted sale', async () => {
      on();
      await request(app).post(`/api/invoices/${invoiceId}/cancel`).set('Cookie', adminCookies).send({}).expect(200);

      const response = await send(salesCookies).expect(422);

      expect(response.body.error.message).toMatch(/posted invoice/i);
    });

    it('asks for a number when the customer has none on file, against the phone box', async () => {
      on();
      await prisma.customer.update({ where: { id: customerId }, data: { phone: null } });

      const response = await send(salesCookies).expect(422);

      expect(response.body.error.details.fieldErrors.phone[0]).toMatch(/no phone number/i);
      await send(salesCookies, { phone: '0300-1234567' }).expect(201);
    });

    it('refuses a number that cannot be messaged', async () => {
      on();

      const response = await send(salesCookies, { phone: '042 35123456' }).expect(422);

      expect(response.body.error.message).toMatch(/landline/i);
    });

    it('says when the invoice does not exist, and when WhatsApp is switched off', async () => {
      on();
      await send(salesCookies, {}, '99999999-9999-4999-8999-999999999999').expect(404);
      vi.restoreAllMocks();

      const response = await send(salesCookies).expect(409);
      expect(response.body.error.message).toMatch(/switched off/i);
    });

    it('needs both the right to send and the right to see invoices', async () => {
      on();
      await request(app).post(`/api/whatsapp/invoices/${invoiceId}/send`).send({}).expect(401);
      // Can see invoices, cannot send.
      await send(staffCookies).expect(403);
      // Can send, cannot see invoices — must not be able to push them to any number.
      await send(senderOnlyCookies).expect(403);
      expect(await prisma.whatsAppMessage.count()).toBe(0);
    });
  });

  describe('POST /api/whatsapp/customers/:id/statement', () => {
    const send = (cookies: string[], body: object = {}, id = customerId) =>
      request(app).post(`/api/whatsapp/customers/${id}/statement`).set('Cookie', cookies).send(body);

    it('queues a statement for all activity, or for a chosen period', async () => {
      on();

      const all = await send(salesCookies).expect(201);
      expect(all.body.data).toMatchObject({ kind: 'STATEMENT', summary: 'Account statement', status: 'QUEUED' });

      const period = await send(salesCookies, { dateFrom: '2026-09-01', dateTo: '2026-09-30' }).expect(201);
      expect(period.body.data.summary).toBe('Account statement, 2026-09-01 to 2026-09-30');
      const stored = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: period.body.data.id } });
      expect(stored).toMatchObject({ rangeFrom: '2026-09-01', rangeTo: '2026-09-30', customerId });
    });

    it('treats a different period as a different statement, and the same one as a repeat', async () => {
      on();
      await send(salesCookies, { dateFrom: '2026-09-01' }).expect(201);
      await send(salesCookies, { dateFrom: '2026-09-01' }).expect(200);
      await send(salesCookies, { dateFrom: '2026-10-01' }).expect(201);

      expect(await prisma.whatsAppMessage.count()).toBe(2);
    });

    it('rejects a date that is not a date, a missing customer and a customer with no number', async () => {
      on();
      await send(salesCookies, { dateFrom: 'last week' }).expect(422);
      await send(salesCookies, {}, '99999999-9999-4999-8999-999999999999').expect(404);
      const response = await send(salesCookies, {}, noPhoneCustomerId).expect(422);
      expect(response.body.error.details.fieldErrors.phone[0]).toMatch(/no phone number/i);
    });

    it('needs the right to see credits as well as to send', async () => {
      on();
      await send(staffCookies).expect(403);
      await send(senderOnlyCookies).expect(403);
    });
  });

  describe('POST /api/whatsapp/customers/:id/reminder', () => {
    const send = (cookies: string[], body: object = {}, id = customerId) =>
      request(app).post(`/api/whatsapp/customers/${id}/reminder`).set('Cookie', cookies).send(body);

    it('queues a reminder for a customer who owes money', async () => {
      on();

      const response = await send(salesCookies).expect(201);

      expect(response.body.data).toMatchObject({ kind: 'REMINDER', summary: 'Balance reminder', status: 'QUEUED' });
    });

    it('tells the person now when there is nothing to remind about', async () => {
      on();
      await prisma.customerTransaction.create({ data: { customerId, type: 'PAYMENT', amount: '-400', createdById: adminId } });

      const response = await send(salesCookies).expect(422);

      expect(response.body.error.message).toMatch(/no outstanding balance/i);
      expect(await prisma.whatsAppMessage.count()).toBe(0);
    });

    it('queues one reminder when pressed twice', async () => {
      on();
      await send(salesCookies).expect(201);
      await send(salesCookies).expect(200);

      expect(await prisma.whatsAppMessage.count()).toBe(1);
    });

    it('needs the right to see credits as well as to send', async () => {
      on();
      await send(staffCookies).expect(403);
      await send(senderOnlyCookies).expect(403);
    });
  });

  describe('the delivery log', () => {
    it('names each kind of message by what it is, not by an empty body', async () => {
      on();
      await request(app).post(`/api/whatsapp/invoices/${invoiceId}/send`).set('Cookie', salesCookies).send({}).expect(201);
      await request(app).post(`/api/whatsapp/customers/${customerId}/reminder`).set('Cookie', salesCookies).send({}).expect(201);
      await request(app)
        .post('/api/whatsapp/messages')
        .set('Cookie', salesCookies)
        .send({ phone: '0300-1234567', body: 'Hello there' })
        .expect(201);

      const list = await request(app).get('/api/whatsapp/messages').set('Cookie', salesCookies).expect(200);

      const summaries = list.body.data.map((item: { summary: string }) => item.summary).sort();
      expect(summaries).toEqual([`Invoice ${invoiceNumber}`, 'Balance reminder', 'Hello there'].sort());
    });
  });
});
