import { describe, expect, it } from 'vitest';
import { addToCart, cartProblem, cartTotals, emptyDraft, toBookingPayload } from './cart';
import type { CartLine } from './cart';

const line = (overrides: Partial<CartLine> = {}): CartLine => ({
  productId: 'p1',
  productName: 'Basmati Rice 5kg',
  unitId: 'pcs',
  unitName: 'pcs',
  conversion: '1',
  quantity: '2',
  unitPrice: '150',
  discountType: 'AMOUNT',
  discountValue: '0',
  imagePath: null,
  ...overrides,
});

describe('the order being taken', () => {
  it('adds the same product and unit to one line', () => {
    const lines = addToCart(addToCart([], line()), line({ quantity: '1.5' }));

    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe('3.5');
  });

  it('keeps a carton and a piece of one product apart', () => {
    const lines = addToCart([line()], line({ unitId: 'ctn', unitName: 'carton', conversion: '12', unitPrice: '1700' }));

    expect(lines.map((entry) => entry.unitName)).toEqual(['pcs', 'carton']);
  });

  it('keeps the earlier discount when the line is added to without one', () => {
    const lines = addToCart([line({ discountValue: '20' })], line());

    expect(lines[0]).toMatchObject({ quantity: '4', discountValue: '20' });
  });

  it('takes off line discounts and then the order discount', () => {
    const totals = cartTotals({
      lines: [line({ discountType: 'PERCENT', discountValue: '10' }), line({ productId: 'p2', unitPrice: '100' })],
      discount: '20',
    });

    expect(totals).toMatchObject({ subtotal: '500.00', itemDiscount: '30.00', total: '450.00' });
  });

  it('says what is missing before an order can be sent', () => {
    const draft = emptyDraft();
    expect(cartProblem(draft, false)).toBe('Choose a customer, or add a new one.');

    draft.newCustomer = { name: 'Bismillah Store', phone: '', address: '', areaId: '' };
    expect(cartProblem(draft, true)).toBe('Choose the new customer’s area.');
    expect(cartProblem(draft, false)).toBe('Add at least one product.');

    draft.lines = [line()];
    draft.discount = '999';
    expect(cartProblem(draft, false)).toBe('The discount is larger than the order.');

    draft.discount = '';
    expect(cartProblem(draft, false)).toBeNull();
  });

  it('sends either the customer or the new customer, never both', () => {
    const known = toBookingPayload({ ...emptyDraft(), customerId: 'c1', lines: [line()] }, 'r1', '2026-12-14T05:00:00Z');
    expect(known.customerId).toBe('c1');
    expect(known.newCustomer).toBeUndefined();
    expect(known.items[0]).toMatchObject({ unitPrice: '150', discountValue: '0' });

    const fresh = toBookingPayload(
      {
        ...emptyDraft(),
        newCustomer: { name: ' Bismillah Store ', phone: '', address: '', areaId: 'a1' },
        lines: [line()],
      },
      'r2',
      '2026-12-14T05:00:00Z',
    );
    expect(fresh.customerId).toBeUndefined();
    expect(fresh.newCustomer).toEqual({ name: 'Bismillah Store', phone: null, address: null, areaId: 'a1' });
  });
});
