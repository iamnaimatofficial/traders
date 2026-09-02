import { describe, expect, it } from 'vitest';
import { PaymentPartyType } from '@prisma/client';
import { createPaymentSchema, listPaymentsQuerySchema } from '../../src/modules/payments/payment.schema.js';
import { createAdjustmentSchema, listOutstandingQuerySchema } from '../../src/modules/credits/credit.schema.js';

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';

describe('createPaymentSchema', () => {
  const customerPayment = {
    partyType: PaymentPartyType.CUSTOMER,
    customerId: CUSTOMER_ID,
    amount: '5000',
    paymentMethod: 'Cash',
  };

  it('accepts a customer payment', () => {
    expect(createPaymentSchema.parse(customerPayment)).toMatchObject({ amount: '5000', paymentMethod: 'Cash' });
  });

  it('accepts a supplier payment', () => {
    expect(
      createPaymentSchema.safeParse({
        partyType: PaymentPartyType.SUPPLIER,
        supplierId: SUPPLIER_ID,
        amount: '4000',
        paymentMethod: 'Bank',
      }).success,
    ).toBe(true);
  });

  it('requires the identifier that matches the party kind', () => {
    // A customer payment naming only a supplier is incoherent, and vice versa.
    expect(createPaymentSchema.safeParse({ ...customerPayment, customerId: undefined }).success).toBe(false);
    expect(
      createPaymentSchema.safeParse({
        partyType: PaymentPartyType.SUPPLIER,
        customerId: CUSTOMER_ID,
        amount: '10',
        paymentMethod: 'Cash',
      }).success,
    ).toBe(false);
  });

  it('rejects a zero or negative amount', () => {
    expect(createPaymentSchema.safeParse({ ...customerPayment, amount: '0' }).success).toBe(false);
    expect(createPaymentSchema.safeParse({ ...customerPayment, amount: '-100' }).success).toBe(false);
  });

  it('rejects more than two decimal places', () => {
    expect(createPaymentSchema.parse({ ...customerPayment, amount: '5000.55' }).amount).toBe('5000.55');
    expect(createPaymentSchema.safeParse({ ...customerPayment, amount: '5000.555' }).success).toBe(false);
  });

  it('requires a payment method', () => {
    expect(createPaymentSchema.safeParse({ ...customerPayment, paymentMethod: undefined }).success).toBe(false);
    expect(createPaymentSchema.safeParse({ ...customerPayment, paymentMethod: 'C' }).success).toBe(false);
  });

  it('rejects a future-dated payment', () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const result = createPaymentSchema.safeParse({ ...customerPayment, date: tomorrow });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(['date']);
  });

  it('accepts a backdated payment', () => {
    const lastWeek = new Date(Date.now() - 7 * 86_400_000);
    expect(createPaymentSchema.safeParse({ ...customerPayment, date: lastWeek }).success).toBe(true);
  });

  it('turns a blank reference into null', () => {
    expect(createPaymentSchema.parse({ ...customerPayment, reference: '  ' }).reference).toBeNull();
  });
});

describe('listPaymentsQuerySchema', () => {
  it('defaults to an unfiltered, paginated first page', () => {
    expect(listPaymentsQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 25,
      partyType: 'all',
      customerId: 'all',
      supplierId: 'all',
    });
  });

  it('caps the page size', () => {
    expect(listPaymentsQuerySchema.safeParse({ pageSize: 500 }).success).toBe(false);
  });
});

describe('createAdjustmentSchema', () => {
  const adjustment = { direction: 'increase' as const, amount: '2500', reason: 'Goods received on credit' };

  it('accepts an increase and a decrease', () => {
    expect(createAdjustmentSchema.parse(adjustment).direction).toBe('increase');
    expect(createAdjustmentSchema.parse({ ...adjustment, direction: 'decrease' }).direction).toBe('decrease');
  });

  it('takes an unsigned amount and a separate direction, so intent is explicit', () => {
    // A signed amount would leave the sign convention to be guessed at each call site.
    expect(createAdjustmentSchema.safeParse({ ...adjustment, amount: '-2500' }).success).toBe(false);
  });

  it('requires a reason — an unexplained balance change is worse than none', () => {
    expect(createAdjustmentSchema.safeParse({ ...adjustment, reason: undefined }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...adjustment, reason: 'x' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...adjustment, reason: '   ' }).success).toBe(false);
  });

  it('rejects a direction it does not recognise', () => {
    expect(createAdjustmentSchema.safeParse({ ...adjustment, direction: 'write-off' }).success).toBe(false);
  });

  it('rejects a zero amount and a future date', () => {
    expect(createAdjustmentSchema.safeParse({ ...adjustment, amount: '0' }).success).toBe(false);
    expect(
      createAdjustmentSchema.safeParse({ ...adjustment, date: new Date(Date.now() + 86_400_000) }).success,
    ).toBe(false);
  });
});

describe('listOutstandingQuerySchema', () => {
  it('shows parties who owe money by default', () => {
    expect(listOutstandingQuerySchema.parse({})).toMatchObject({ balance: 'owing', status: 'active', page: 1 });
  });

  it('accepts only the four known balance filters', () => {
    for (const balance of ['owing', 'settled', 'advance', 'all']) {
      expect(listOutstandingQuerySchema.safeParse({ balance }).success, balance).toBe(true);
    }
    expect(listOutstandingQuerySchema.safeParse({ balance: 'overdue' }).success).toBe(false);
  });
});
