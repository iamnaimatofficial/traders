import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SalaryType } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';
import { commissionFor } from '../../src/modules/payroll/commission.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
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

/** Midday on a day, in Karachi. */
const on = (day: string) => new Date(`${day}T07:00:00Z`);

/**
 * What a month's commission comes to.
 *
 * Everything is sold, paid and returned through the API and only then moved to its day, so
 * the sums are checked against real bills and a real ledger.
 */
suite('commission', () => {
  let app: Express;
  let admin: string[];
  let customerId: string;
  let productId: string;
  let ali: string;
  let bilal: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    await ensureDefaultPaymentMethods();
    admin = await signIn(app, await createTestUser({ role: 'administrator' }));
    ali = (await createTestUser({ role: 'order-booker', name: 'Ali Raza' })).id;
    bilal = (await createTestUser({ role: 'order-booker', name: 'Bilal Ahmed' })).id;
    await pay(ali, 'SALARY_COMMISSION', '2', '4');
    await pay(bilal, 'COMMISSION', '2.5', '4');
    const typeId = (await createCustomerTypeRecord()).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Bismillah Traders', typeId } })).id;
    productId = (
      await createProductRecord((await createCategoryRecord()).id, { name: 'Tapal Tea', sku: 'TEA', purchasePrice: '1', sellingPrice: '1000', currentStock: '5000' })
    ).id;
  });

  const pay = (id: string, salaryType: SalaryType, commissionRate: string, recoveryRate: string) =>
    prisma.user.update({ where: { id }, data: { salaryType, salary: '30000', commissionRate, recoveryRate } });
  const send = async (path: string, body: object) =>
    (await request(app).post(`/api${path}`).set('Cookie', admin).send(body).expect(201)).body.data;

  /** A sale of one item at `total`, all on credit unless some is paid. */
  const sell = async (booker: string, total: string, date: Date, { quantity = '1', paidAmount = '0' } = {}) => {
    const { invoice } = await send('/invoices', {
      customerId,
      orderBookerId: booker,
      items: [{ productId, quantity, unitPrice: total }],
      paidAmount,
    });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { date } });
    return invoice as { id: string; items: { id: string }[] };
  };
  const receive = async (amount: string, date: Date) => {
    const { payment } = await send('/payments', { partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash' });
    await prisma.payment.update({ where: { id: payment.id }, data: { date } });
  };
  const bringBack = async (quantity: string, total: string, date: Date, cashPaid = '0', invoiceItemId?: string) => {
    const saved = await send('/sales-returns', {
      customerId,
      clientRequestId: randomUUID(),
      items: [{ productId, quantity, unitPrice: String(Number(total) / Number(quantity)), invoiceItemId, reason: 'DID_NOT_SELL', restock: true }],
      total,
      cashPaid,
    });
    await prisma.salesReturn.update({ where: { id: saved.id }, data: { date } });
    return saved as { id: string };
  };
  const earned = async (month = '2026-01') =>
    commissionFor(
      await prisma.user.findMany({ select: { id: true, salaryType: true, commissionRate: true, recoveryRate: true } }),
      month,
      'Asia/Karachi',
    );

  it('pays 2% of sales less returns, and 4% of recovery', async () => {
    await sell(ali, '1000', on('2026-01-05'), { quantity: '500', paidAmount: '300000' });
    await bringBack('20', '20000', on('2026-01-10'), '20000');
    await receive('200000', on('2026-01-20'));

    expect((await earned()).get(ali)).toEqual({
      sales: { sold: '500000', returned: '20000', invoiceCount: 1, base: '480000', rate: '2', amount: '9600' },
      // The 300,000 taken with the sale is sales, not recovery.
      recovery: { base: '200000', rate: '4', amount: '8000' },
      total: '17600',
    });
  });

  it('shares one receipt between the bookers whose credit it pays off, oldest first', async () => {
    await sell(ali, '600', on('2026-01-02'));
    await sell(bilal, '900', on('2026-01-03'));
    await receive('1000', on('2026-01-20'));

    const month = await earned();
    expect(month.get(ali)?.recovery).toEqual({ base: '600', rate: '4', amount: '24' });
    expect(month.get(bilal)?.recovery).toEqual({ base: '400', rate: '4', amount: '16' });
  });

  it('agrees with the Order booker report', async () => {
    await sell(ali, '600', on('2026-01-02'));
    await sell(bilal, '900', on('2026-01-03'));
    await receive('1000', on('2026-01-20'));
    await receive('500', on('2026-02-02'));

    const report = await request(app)
      .get('/api/reports/order-booker-performance?dateFrom=2026-01-01&dateTo=2026-01-31')
      .set('Cookie', admin)
      .expect(200);
    const month = await earned();
    for (const [name, id] of [['Ali Raza', ali], ['Bilal Ahmed', bilal]] as const) {
      const row = report.body.data.rows.find((entry: { booker: string }) => entry.booker === name);
      expect({ sales: month.get(id)?.sales.sold, recovered: month.get(id)?.recovery.base }).toEqual({ sales: row.sales, recovered: row.recovered });
    }
  });

  it('pays nothing for a bill that was cancelled, or for money that paid it', async () => {
    const bill = await sell(ali, '1000', on('2026-01-05'));
    await receive('1000', on('2026-01-20'));
    expect((await earned()).get(ali)?.total).toBe('60');

    await request(app).post(`/api/invoices/${bill.id}/cancel`).set('Cookie', admin).send({}).expect(200);
    expect((await earned()).get(ali)).toMatchObject({ sales: { sold: '0', invoiceCount: 0 }, recovery: { base: '0' }, total: '0' });
  });

  it('takes a return off the month it came back, from whoever sold it, and never below nothing', async () => {
    const bill = await sell(ali, '1000', on('2026-01-05'), { quantity: '3' });
    const other = await sell(bilal, '400', on('2026-02-06'));
    // Brought back with Ali's bill, though Bilal sold them the same thing since.
    const first = await bringBack('1', '400', on('2026-02-10'), '0', bill.items[0]!.id);
    expect(other.id).not.toBe(bill.id);
    await receive('1000', on('2026-02-20'));

    expect((await earned()).get(ali)?.sales).toMatchObject({ sold: '3000', returned: '0', amount: '60' });
    const february = await earned('2026-02');
    // Nothing sold that month: the return earns zero, and leaves the recovery alone.
    expect(february.get(ali)).toMatchObject({ sales: { sold: '0', returned: '400', base: '-400', amount: '0' }, recovery: { amount: '40' }, total: '40' });
    expect(february.get(bilal)?.sales).toMatchObject({ sold: '400', returned: '0' });

    await request(app).post(`/api/sales-returns/${first.id}/cancel`).set('Cookie', admin).send({ reason: 'Mistake' }).expect(200);
    expect((await earned('2026-02')).get(ali)?.sales.returned).toBe('0');
  });

  it('shares goods brought back without a bill between the bookers who sold them', async () => {
    await sell(ali, '100', on('2026-01-05'), { quantity: '100' });
    await sell(bilal, '100', on('2026-01-20'));
    await bringBack('50', '5000', on('2026-01-25'));

    const month = await earned();
    // Bilal sold one of the fifty; the rest can only be Ali's.
    expect(month.get(bilal)?.sales).toMatchObject({ sold: '100', returned: '100', amount: '0' });
    expect(month.get(ali)?.sales).toMatchObject({ sold: '10000', returned: '4900', base: '5100', amount: '102' });
  });

  it('goes by the month in Karachi, and rounds each part to the paisa', async () => {
    await sell(bilal, '333.33', new Date('2026-01-31T18:30:00Z'));
    await sell(bilal, '1000', new Date('2026-01-31T19:00:00Z'));
    expect((await earned()).get(bilal)?.sales).toMatchObject({ sold: '333.33', amount: '8.33' });
    expect((await earned('2026-02')).get(bilal)?.sales).toMatchObject({ sold: '1000', amount: '25' });
  });

  it('leaves out anyone on a salary alone', async () => {
    await pay(ali, 'FIXED', '0', '0');
    await sell(ali, '1000', on('2026-01-05'));
    const month = await earned();
    expect(month.has(ali)).toBe(false);
    expect(month.get(bilal)).toMatchObject({ sales: { sold: '0' }, total: '0' });
  });
});
