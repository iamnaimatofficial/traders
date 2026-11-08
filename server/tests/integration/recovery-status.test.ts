import { LedgerEntryType, PaymentPartyType } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { createAdjustmentSchema } from '../../src/modules/credits/credit.schema.js';
import { createAdjustment } from '../../src/modules/credits/credit.service.js';
import { createInvoiceSchema } from '../../src/modules/invoices/invoice.schema.js';
import { cancelInvoice, createInvoice } from '../../src/modules/invoices/invoice.service.js';
import { createPaymentSchema } from '../../src/modules/payments/payment.schema.js';
import { recordPayment } from '../../src/modules/payments/payment.service.js';
import { DEFAULT_RECOVERY_SETTINGS } from '../../src/modules/recovery/recovery-settings.js';
import { recoveryStatus, type RecoveryEntry } from '../../src/modules/recovery/status.js';
import { getRecoveryStatuses } from '../../src/modules/recovery/status.store.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
} from '../helpers/database.js';
import {
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The loader reads only the part of each ledger after the last point where the
 * customer owed nothing. These tests hold it to the pure function run over the
 * whole ledger, so cutting the history can never change an answer.
 *
 * Ledgers are written through the real services, then each new entry is moved to
 * 10:00 shop time (Karachi, UTC+5) on the named date, a second apart in the order
 * written, so same-day entries keep their order.
 */
const ZONE = 'Asia/Karachi';

/** 12:00 shop time on the named date. */
const at = (date: string) => new Date(`${date}T12:00:00+05:00`);

suite('recovery statuses from the ledger', () => {
  let actorId: string;
  let typeId: string;
  let productId: string;
  let seq = 0;

  beforeAll(() => migrateTestDatabase());
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    actorId = (await createTestUser({ role: 'administrator' })).id;
    typeId = (await createCustomerTypeRecord()).id;
    productId = (await createProductRecord((await createCategoryRecord()).id, { currentStock: '100000' })).id;
  });

  /** 10:00 shop time on the date, plus one second per entry written so far. */
  const when = (date: string) => new Date(new Date(`${date}T10:00:00+05:00`).getTime() + ++seq * 1000);

  const customer = async (name: string) =>
    (await prisma.customer.create({ data: { name, typeId, code: customerCodeFixture() }, select: { id: true } })).id;

  const invoice = async (customerId: string, date: string, total: string, paidAmount = '0') => {
    const input = createInvoiceSchema.parse({
      customerId,
      items: [{ productId, quantity: '1', unitPrice: total }],
      paidAmount,
      paymentMethod: 'Cash',
    });
    const { invoice: created } = await createInvoice(input, actorId);
    await prisma.customerTransaction.updateMany({
      where: { invoiceId: created.id, type: { in: [LedgerEntryType.INVOICE, LedgerEntryType.PAYMENT] } },
      data: { createdAt: when(date) },
    });
    return created.id;
  };

  const cancel = async (invoiceId: string, date: string) => {
    await cancelInvoice(invoiceId, null, actorId);
    await prisma.customerTransaction.updateMany({
      where: { invoiceId, type: LedgerEntryType.REVERSAL },
      data: { createdAt: when(date) },
    });
  };

  const pay = async (customerId: string, date: string, amount: string) => {
    const input = createPaymentSchema.parse({
      partyType: PaymentPartyType.CUSTOMER,
      customerId,
      amount,
      paymentMethod: 'Cash',
    });
    const { payment } = await recordPayment(input, actorId);
    await prisma.customerTransaction.updateMany({ where: { referenceId: payment.id }, data: { createdAt: when(date) } });
  };

  /** A manual adjustment, dated through the service itself: this is how a back-dated one is made. */
  const adjust = async (customerId: string, date: string, signed: number) => {
    const input = createAdjustmentSchema.parse({
      direction: signed > 0 ? 'increase' : 'decrease',
      amount: String(Math.abs(signed)),
      date: when(date),
      reason: 'Correction',
    });
    await createAdjustment('customer', customerId, input, actorId);
  };

  /** No service posts a customer RETURN or a bare OPENING_BALANCE at a chosen time, so these go in directly. */
  const entry = async (customerId: string, date: string, type: LedgerEntryType, amount: string) => {
    await prisma.customerTransaction.create({
      data: { customerId, type, amount, createdById: actorId, createdAt: when(date) },
    });
  };

  /** The whole ledger, cancelled sales and all, as the pure function takes it. */
  const allEntries = async (customerId: string): Promise<RecoveryEntry[]> => {
    const rows = await prisma.customerTransaction.findMany({
      where: { customerId },
      select: { id: true, type: true, amount: true, createdAt: true, invoiceId: true },
    });
    return rows.map((row) => ({ ...row, amount: row.amount.toString() }));
  };

  const expectedFor = async (customerId: string, now: Date) => {
    const row = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { remindersPaused: true, remindersResumedAt: true },
    });
    const pause = { paused: row.remindersPaused, resumedAt: row.remindersResumedAt };
    return { customerId, ...recoveryStatus(await allEntries(customerId), DEFAULT_RECOVERY_SETTINGS, pause, now, ZONE) };
  };

  it('matches the pure function on the whole ledger, for every seeded customer', async () => {
    const ids: string[] = [];
    const seeded = async (name: string, write: (id: string) => Promise<void>) => {
      const id = await customer(name);
      await write(id);
      ids.push(id);
    };

    await seeded('E1 one invoice', async (id) => {
      await invoice(id, '2026-10-01', '1000');
    });
    await seeded('E2 half paid, then a new invoice resets', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-08', '510');
      await invoice(id, '2026-10-10', '300');
    });
    await seeded('E3 half paid, no new invoice', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-08', '510');
    });
    await seeded('E4 under half paid', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-08', '400');
      await invoice(id, '2026-10-10', '300');
    });
    await seeded('E5 exactly half paid', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-08', '500');
      await invoice(id, '2026-10-10', '300');
    });
    await seeded('E6 a return', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await entry(id, '2026-10-05', LedgerEntryType.RETURN, '-300');
    });
    await seeded('E7 an advance, then an invoice', async (id) => {
      await pay(id, '2026-10-01', '200');
      await invoice(id, '2026-10-03', '1000');
    });
    await seeded('E8 paid in full', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-12', '1000');
    });
    await seeded('E9 a cancelled invoice', async (id) => {
      await cancel(await invoice(id, '2026-10-01', '1000'), '2026-10-02');
    });
    await seeded('invoice, full payment, invoice', async (id) => {
      await invoice(id, '2026-09-01', '500');
      await pay(id, '2026-09-05', '500');
      await invoice(id, '2026-10-02', '700');
    });
    await seeded('a cancelled invoice that took money at the counter', async (id) => {
      const cancelled = await invoice(id, '2026-10-01', '1000', '400');
      await invoice(id, '2026-10-03', '600');
      await cancel(cancelled, '2026-10-05');
    });
    await seeded('a back-dated adjustment', async (id) => {
      await invoice(id, '2026-10-01', '1000');
      await pay(id, '2026-10-10', '1000');
      // Written after the payment, dated before the invoice: it sorts first.
      await adjust(id, '2026-09-20', 300);
    });
    await seeded('a back-dated credit splitting a later settlement', async (id) => {
      await invoice(id, '2026-09-01', '800');
      await invoice(id, '2026-09-25', '400');
      await adjust(id, '2026-09-10', -800);
    });
    await seeded('an INVOICE before the cut, its REVERSAL after', async (id) => {
      const cancelled = await invoice(id, '2026-09-01', '500');
      await invoice(id, '2026-09-02', '300');
      await pay(id, '2026-09-10', '300');
      await invoice(id, '2026-10-01', '1000');
      await cancel(cancelled, '2026-10-05');
    });
    await seeded('a settling payment waits for the next invoice to reset the clock', async (id) => {
      await invoice(id, '2026-09-01', '1000');
      await pay(id, '2026-09-05', '1000');
      await adjust(id, '2026-09-20', 400);
      await invoice(id, '2026-10-01', '300');
    });
    await seeded('an opening balance, paused', async (id) => {
      await entry(id, '2026-09-15', LedgerEntryType.OPENING_BALANCE, '2500');
      await pay(id, '2026-09-30', '700');
      await prisma.customer.update({
        where: { id },
        data: { remindersPaused: true, remindersResumedAt: at('2026-10-30') },
      });
    });
    await seeded('nothing on the ledger', async () => {});

    for (const day of ['2026-10-09', '2026-10-20', '2026-11-05']) {
      const now = at(day);
      const expected = await Promise.all(ids.map((id) => expectedFor(id, now)));

      const requested = await getRecoveryStatuses({ customerIds: ids, now });
      expect([...requested.values()]).toEqual(expected);

      const owing = await getRecoveryStatuses({ now });
      expect([...owing.values()].sort(byCustomer)).toEqual(
        expected.filter((status) => Number(status.balance) > 0).sort(byCustomer),
      );
    }
  });

  it('carries a negative balance at the cut point as credit', async () => {
    const id = await customer('Advance');
    await invoice(id, '2026-09-01', '500');
    await pay(id, '2026-09-02', '700');
    await invoice(id, '2026-10-01', '1000');

    const status = (await getRecoveryStatuses({ now: at('2026-10-20') })).get(id);
    expect(status).toMatchObject({
      customerId: id,
      balance: '800.00',
      overdueAmount: '800.00',
      clockDate: '2026-10-01',
      status: 'LATE',
    });
  });

  it('carries a waiting reset across the cut to the next invoice', async () => {
    // The payment of 1,000 is the cut, and it arms the reset. The adjustment after it
    // is not an invoice, so the reset is still waiting when the invoice of 300 comes:
    // it fires and moves the adjustment's 400 onto 1 Oct.
    const id = await customer('Waiting reset');
    await invoice(id, '2026-09-01', '1000');
    await pay(id, '2026-09-05', '1000');
    await adjust(id, '2026-09-20', 400);
    await invoice(id, '2026-10-01', '300');

    const now = at('2026-10-05');
    const status = (await getRecoveryStatuses({ now })).get(id);
    expect(status).toMatchObject({ clockDate: '2026-10-01', status: 'NOT_DUE', balance: '700.00', overdueAmount: '0.00' });
    expect(status).toEqual(await expectedFor(id, now));
  });

  it('returns only customers who owe when no ids are given', async () => {
    const owing = await customer('Owing');
    await invoice(owing, '2026-10-01', '1000');
    const settled = await customer('Settled');
    await invoice(settled, '2026-10-01', '1000');
    await pay(settled, '2026-10-02', '1000');
    const advance = await customer('Advance');
    await pay(advance, '2026-10-01', '200');
    await customer('Nothing');

    const statuses = await getRecoveryStatuses({ now: at('2026-10-20') });
    expect([...statuses.keys()]).toEqual([owing]);
  });

  it('returns the requested customers when ids are given, including a CLEAR one as CLEAR', async () => {
    const owing = await customer('Owing');
    await invoice(owing, '2026-10-01', '1000');
    const advance = await customer('Advance');
    await pay(advance, '2026-10-01', '200');
    const nothing = await customer('Nothing');
    await customer('Not asked for');

    const statuses = await getRecoveryStatuses({ customerIds: [owing, advance, nothing], now: at('2026-10-20') });
    expect([...statuses.keys()].sort()).toEqual([owing, advance, nothing].sort());
    expect(statuses.get(owing)).toMatchObject({ status: 'LATE', balance: '1000.00' });
    expect(statuses.get(advance)).toMatchObject({ status: 'CLEAR', balance: '-200.00', clockDate: null });
    expect(statuses.get(nothing)).toMatchObject({ status: 'CLEAR', balance: '0.00', clockDate: null });
  });

  it('answers an empty id list without a query', async () => {
    expect((await getRecoveryStatuses({ customerIds: [] })).size).toBe(0);
  });
});

const byCustomer = (a: { customerId: string }, b: { customerId: string }) => a.customerId.localeCompare(b.customerId);
