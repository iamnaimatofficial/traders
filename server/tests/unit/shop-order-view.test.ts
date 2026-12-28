import { describe, expect, it } from 'vitest';
import { orderSecret, secretOpens } from '../../src/modules/shop/order-secret.js';
import { orderHistory } from '../../src/modules/shop/shop-order.view.js';

const at = (hour: number) => new Date(Date.UTC(2026, 11, 28, hour));
const NOW = at(12);

type Order = Parameters<typeof orderHistory>[0];
const order = (overrides: Partial<Order> = {}): Order => ({
  status: 'PENDING',
  receivedAt: at(1),
  expiresAt: at(20),
  closedAt: null,
  steps: [],
  invoice: null,
  ...overrides,
});
const sale = (status: 'DRAFT' | 'POSTED' | 'CANCELLED', times: Date[] = []) => ({
  status,
  updatedAt: at(9),
  customerTransactions: times.map((createdAt) => ({ createdAt })),
});
const step = (name: 'PROCESSING' | 'READY' | 'DISPATCHED' | 'DELIVERED', hour: number) => ({ step: name, at: at(hour) });
const read = (value: Order) => orderHistory(value, NOW).map((entry) => [entry.status, new Date(entry.at).getUTCHours()]);

/** What the customer is told about their order, for everything that can have happened to it. */
describe('the status of an online order', () => {
  it.each<[string, Order, [string, number][]]>([
    ['waiting', order(), [['pending', 1]]],
    ['nobody answered in time', order({ expiresAt: at(5) }), [['pending', 1], ['cancelled', 5]]],
    ['turned down, or cancelled by the customer', order({ status: 'REJECTED', closedAt: at(3) }), [['pending', 1], ['cancelled', 3]]],
    ['saved as a draft sale', order({ status: 'APPROVED', closedAt: at(3), invoice: sale('DRAFT') }), [['pending', 1]]],
    ['confirmed', order({ status: 'APPROVED', closedAt: at(3), invoice: sale('POSTED', [at(3)]) }), [['pending', 1], ['confirmed', 3]]],
    ['a draft posted later', order({ status: 'APPROVED', closedAt: at(3), invoice: sale('POSTED', [at(6)]) }), [['pending', 1], ['confirmed', 6]]],
    [
      'on its way, with a step skipped',
      order({ status: 'APPROVED', closedAt: at(3), invoice: sale('POSTED', [at(3)]), steps: [step('DISPATCHED', 7), step('PROCESSING', 4)] }),
      [['pending', 1], ['confirmed', 3], ['processing', 4], ['dispatched', 7]],
    ],
    [
      'its sale cancelled after a step',
      order({ status: 'APPROVED', closedAt: at(3), invoice: sale('CANCELLED', [at(3), at(8)]), steps: [step('PROCESSING', 4)] }),
      [['pending', 1], ['confirmed', 3], ['processing', 4], ['cancelled', 8]],
    ],
  ])('%s', (_name, value, expected) => {
    expect(read(value)).toEqual(expected);
  });
});

describe('the secret of an order', () => {
  it('opens that order and no other', () => {
    const secret = orderSecret('a');
    expect(secret).toMatch(/^[\w-]{43}$/);
    expect(orderSecret('a')).toBe(secret);
    expect(secretOpens('a', secret)).toBe(true);
    expect(secretOpens('b', secret)).toBe(false);
    expect(secretOpens('a', '')).toBe(false);
  });
});
