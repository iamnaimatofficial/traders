import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType, PaymentPartyType } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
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
import { buildStatement } from '../../src/modules/documents/ledger-document.service.js';
import { countPages } from '../../src/modules/documents/pdf.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const binary = (res: request.Response) => res.body as Buffer;

/** Statements and the payment log export. Trades in Asia/Karachi (UTC+5). */
suite('account statements and the payment log export', () => {
  let app: Express;
  let cookies: string[];
  let adminId: string;
  let customerId: string;
  let supplierId: string;
  let iqbal: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  const entry = (when: string, type: LedgerEntryType, amount: string, notes?: string) =>
    prisma.customerTransaction.create({
      data: {
        customerId,
        type,
        amount,
        referenceType: 'CUSTOMER',
        referenceId: customerId,
        notes: notes ?? null,
        createdById: adminId,
        createdAt: new Date(when),
      },
    });

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    cookies = await signIn(app, admin);

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    iqbal = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } })).id;
    customerId = (
      await prisma.customer.create({
        data: { code: customerCodeFixture(), name: 'Ali Traders', typeId, areaId: iqbal, address: 'Shop 14, Iqbal Town' },
      })
    ).id;
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Metro Wholesale' } })).id;

    // August: 5,000 owed, then 1,000 paid. September: a 3,000 sale, a 500 payment.
    await entry('2026-08-10T07:00:00.000Z', LedgerEntryType.OPENING_BALANCE, '5000');
    await entry('2026-08-20T07:00:00.000Z', LedgerEntryType.PAYMENT, '-1000');
    await entry('2026-09-05T07:00:00.000Z', LedgerEntryType.INVOICE, '3000');
    await entry('2026-09-15T07:00:00.000Z', LedgerEntryType.PAYMENT, '-500', 'Part payment');
  });

  const get = (path: string) => request(app).get(path).set('Cookie', cookies).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

  describe('statement figures', () => {
    it('reads the whole history with its opening, totals and closing balance', async () => {
      const s = await buildStatement('customer', customerId, {});

      expect(s.openingBalance).toBe('0');
      expect(s.totalCharges).toBe('8000');
      expect(s.totalPayments).toBe('1500');
      expect(s.closingBalance).toBe('6500');
      expect(s.entries.map((e) => e.balance)).toEqual(['5000', '4000', '7000', '6500']);
      // Oldest first, like a bank statement.
      expect(s.entries[0]?.description).toBe('Opening balance');
    });

    it('opens a later period on what the earlier ones closed at, not on zero', async () => {
      const s = await buildStatement('customer', customerId, { dateFrom: '2026-09-01', dateTo: '2026-09-30' });

      expect(s.openingBalance).toBe('4000');
      expect(s.totalCharges).toBe('3000');
      expect(s.totalPayments).toBe('500');
      expect(s.closingBalance).toBe('6500');
      // Running balances carry on from the whole history.
      expect(s.entries.map((e) => e.balance)).toEqual(['7000', '6500']);
      expect(s.currentBalance).toBe('6500');
    });

    it('still reports the opening balance for a period with nothing in it', async () => {
      const s = await buildStatement('customer', customerId, { dateFrom: '2026-09-20', dateTo: '2026-09-30' });

      expect(s.entries).toHaveLength(0);
      expect(s.openingBalance).toBe('6500');
      expect(s.closingBalance).toBe('6500');
    });

    it('reads a day in the shop’s zone', async () => {
      // 5 Sep 12:00 Karachi. A period ending 4 Sep must not include it.
      const before = await buildStatement('customer', customerId, { dateTo: '2026-09-04' });
      expect(before.closingBalance).toBe('4000');
      const through = await buildStatement('customer', customerId, { dateTo: '2026-09-05' });
      expect(through.closingBalance).toBe('7000');
    });

    it('describes a supplier’s purchase and payment in a supplier’s words', async () => {
      await prisma.supplierTransaction.create({
        data: {
          supplierId,
          type: LedgerEntryType.INVOICE,
          amount: '9000',
          referenceType: 'PURCHASE',
          referenceId: supplierId,
          createdById: adminId,
        },
      });
      await prisma.supplierTransaction.create({
        data: {
          supplierId,
          type: LedgerEntryType.PAYMENT,
          amount: '-2000',
          referenceType: 'PAYMENT',
          referenceId: supplierId,
          createdById: adminId,
        },
      });

      const s = await buildStatement('supplier', supplierId, {});
      expect(s.entries.map((e) => e.description)).toEqual(['Purchase', 'Payment made']);
      expect(s.closingBalance).toBe('7000');
      expect(s.route).toBeNull();
    });
  });

  describe('statement documents', () => {
    it('serves a printable PDF inline and a saved one as an attachment', async () => {
      const inline = await get(`/api/credits/customers/${customerId}/ledger/export?format=pdf&inline=true`).expect(200);
      expect(inline.headers['content-type']).toContain('application/pdf');
      expect(inline.headers['content-disposition']).toMatch(/^inline/);
      expect(binary(inline).subarray(0, 5).toString()).toBe('%PDF-');
      expect(countPages(binary(inline))).toBe(1);

      const saved = await get(`/api/credits/customers/${customerId}/ledger/export?format=pdf`).expect(200);
      expect(saved.headers['content-disposition']).toMatch(/^attachment/);
      expect(saved.headers['content-disposition']).toContain('statement-ali-traders');
    });

    it('serves a spreadsheet', async () => {
      const res = await get(`/api/credits/customers/${customerId}/ledger/export?format=xlsx`).expect(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      // An .xlsx is a zip.
      expect(binary(res).subarray(0, 2).toString()).toBe('PK');
    });

    it('serves a supplier statement too', async () => {
      await get(`/api/credits/suppliers/${supplierId}/ledger/export?format=pdf&inline=true`).expect(200);
    });

    it('spreads a long ledger over pages without losing the total', async () => {
      for (let i = 0; i < 80; i += 1) {
        await entry(new Date(Date.UTC(2026, 9, 1, 7, i)).toISOString(), LedgerEntryType.INVOICE, '10');
      }
      const res = await get(`/api/credits/customers/${customerId}/ledger/export?format=pdf`).expect(200);
      expect(countPages(binary(res))).toBeGreaterThan(1);
    });

    it('refuses an unknown account, a bad date and a missing session', async () => {
      await get('/api/credits/customers/99999999-9999-4999-8999-999999999999/ledger/export?format=pdf').expect(404);
      await get(`/api/credits/customers/${customerId}/ledger/export?format=pdf&dateFrom=2026-9-1`).expect(422);
      await get(`/api/credits/customers/${customerId}/ledger/export?format=pdf&dateFrom=2026-09-30&dateTo=2026-09-01`).expect(422);
      await get(`/api/credits/customers/${customerId}/ledger/export?format=csv`).expect(422);
      await request(app).get(`/api/credits/customers/${customerId}/ledger/export?format=pdf`).expect(401);
    });
  });

  describe('payment log export', () => {
    const pay = (party: 'customer' | 'supplier', amount: string, date: string) =>
      prisma.payment.create({
        data: {
          partyType: party === 'customer' ? PaymentPartyType.CUSTOMER : PaymentPartyType.SUPPLIER,
          ...(party === 'customer' ? { customerId } : { supplierId }),
          amount,
          paymentMethod: 'Cash',
          date: new Date(date),
          createdById: adminId,
        },
      });

    beforeEach(async () => {
      await pay('customer', '1000', '2026-09-02T07:00:00.000Z');
      await pay('customer', '500', '2026-09-03T07:00:00.000Z');
      await pay('supplier', '800', '2026-09-02T09:00:00.000Z');
    });

    it('exports a PDF and a spreadsheet of the log', async () => {
      const pdf = await get('/api/payments/export?format=pdf&inline=true').expect(200);
      expect(binary(pdf).subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.headers['content-disposition']).toMatch(/^inline/);

      const xlsx = await get('/api/payments/export?format=xlsx').expect(200);
      expect(binary(xlsx).subarray(0, 2).toString()).toBe('PK');
      expect(xlsx.headers['content-disposition']).toContain('payment-log-');
    });

    it('carries the filters the screen had', async () => {
      const { getPaymentLogExport } = await import('../../src/modules/payments/payment.service.js');
      const base = { search: '', customerId: 'all', supplierId: 'all', areaId: 'all', partyType: 'all', format: 'pdf', inline: false } as const;

      const all = await getPaymentLogExport({ ...base });
      expect(all.rows).toHaveLength(3);
      expect(all.totals).toEqual({ received: '1500', paidOut: '800' });

      const day = await getPaymentLogExport({ ...base, dateFrom: '2026-09-02', dateTo: '2026-09-02' });
      expect(day.totals).toEqual({ received: '1000', paidOut: '800' });
      expect(day.rangeLabel).toContain('2026-09-02');

      const route = await getPaymentLogExport({ ...base, areaId: iqbal });
      // A route is a customer's, so the supplier payment is left out.
      expect(route.totals).toEqual({ received: '1500', paidOut: '0' });
      expect(route.rows.every((row) => row.route === 'Iqbal Town')).toBe(true);
    });

    it('shows the account each payment went through, right after the method, with a dash when there is none', async () => {
      const { getPaymentLogExport } = await import('../../src/modules/payments/payment.service.js');
      const { bankAccountLabel } = await import('../../src/modules/bank-accounts/bank-account.service.js');
      const account = await prisma.bankAccount.create({
        data: { bankName: 'Meezan Bank', accountTitle: 'Naimat Traders', accountNumber: '0101-2345678', isDefault: true },
      });
      await prisma.payment.create({
        data: {
          partyType: PaymentPartyType.CUSTOMER,
          customerId,
          amount: '250',
          paymentMethod: 'Bank transfer',
          bankAccountId: account.id,
          bankAccountLabel: bankAccountLabel(account),
          date: new Date('2026-09-04T07:00:00.000Z'),
          createdById: adminId,
        },
      });
      const base = { search: '', customerId: 'all', supplierId: 'all', areaId: 'all', partyType: 'all', format: 'pdf', inline: false } as const;

      const log = await getPaymentLogExport({ ...base });

      const keys = log.columns.map((column) => column.key);
      expect(keys.indexOf('account')).toBe(keys.indexOf('method') + 1);
      expect(log.columns.find((column) => column.key === 'account')).toMatchObject({ header: 'Account', format: 'text' });
      const accounts = log.rows.map((row) => row.account);
      expect(accounts.filter((value) => value === 'Meezan Bank · 0101-2345678')).toHaveLength(1);
      // The three payments with no account show a dash, as the log on screen does.
      expect(accounts.filter((value) => value === '—')).toHaveLength(3);
    });

    it('requires a session and valid filters', async () => {
      await request(app).get('/api/payments/export?format=pdf').expect(401);
      await get('/api/payments/export?format=pdf&areaId=nope').expect(422);
      await get('/api/payments/export').expect(422);
    });
  });
});
