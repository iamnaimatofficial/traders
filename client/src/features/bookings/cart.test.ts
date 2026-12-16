import { describe, expect, it } from 'vitest';
import { addToCart, cartProblem, cartTotals, changesOfBooking, draftOfBooking, emptyDraft, toBookingPayload } from './cart';
import type { CartLine } from './cart';
import type { BookingDetail } from './bookings.api';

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

describe('cash received', () => {
  const ready = () => ({ ...emptyDraft(), customerId: 'c1', lines: [line()], cashReceived: '300' });

  it('takes cash up to what the order comes to', () => {
    expect(cartProblem(ready(), false)).toBeNull();
    expect(cartProblem({ ...ready(), cashReceived: '' }, false)).toBeNull();
    expect(cartProblem({ ...ready(), cashReceived: '300.5' }, false)).toBe('Cash received is more than the order total.');
    // What counts is the total after the discount.
    expect(cartProblem({ ...ready(), discount: '100', cashReceived: '250' }, false)).toBe(
      'Cash received is more than the order total.',
    );
    expect(cartProblem({ ...ready(), cashReceived: 'abc' }, false)).toBe('Cash received must be an amount of 0 or more.');
  });

  it('sends the cash, or 0 when none was taken', () => {
    expect(toBookingPayload(ready(), 'r1', '2026-12-14T05:00:00Z').cashReceived).toBe('300');
    expect(toBookingPayload({ ...ready(), cashReceived: '  ' }, 'r1', '2026-12-14T05:00:00Z').cashReceived).toBe('0');
  });
});

describe('changing an order that was sent', () => {
  const booking = (overrides: Partial<BookingDetail> = {}): BookingDetail =>
    ({
      id: 'bk1',
      number: 'BK-000001',
      state: 'PENDING',
      customerId: 'c1',
      customerName: 'Ali General Store',
      newCustomer: null,
      subtotal: '300',
      itemDiscount: '0',
      discount: '0',
      total: '300',
      cashReceived: '100',
      notes: 'Deliver Monday',
      updatedAt: '2026-12-15T05:00:00.000Z',
      items: [
        {
          productId: 'p1',
          productName: 'Basmati Rice 5kg',
          unitId: 'pcs',
          unitName: 'pcs',
          conversion: '1',
          quantity: '2',
          unitPrice: '150',
          discountType: 'AMOUNT',
          discountValue: '0',
          discount: '0',
          lineTotal: '300',
          listPrice: '150',
          inStock: '10',
          productActive: true,
          unitActive: true,
          imagePath: null,
        },
      ],
      ...overrides,
    }) as BookingDetail;

  it('opens as the order was taken, price and all', () => {
    const draft = draftOfBooking(booking());

    expect(draft).toMatchObject({
      customerId: 'c1',
      customerName: 'Ali General Store',
      newCustomer: null,
      discount: '',
      cashReceived: '100',
      notes: 'Deliver Monday',
    });
    expect(draft.lines).toEqual([line()]);
  });

  it('opens a new shop’s details for changing', () => {
    const draft = draftOfBooking(
      booking({
        customerId: null,
        customerName: 'Bismillah Store',
        newCustomer: { name: 'Bismillah Store', phone: null, address: null, areaId: 'a1', areaName: 'North' },
      }),
    );

    expect(draft.customerId).toBe('');
    expect(draft.newCustomer).toEqual({ name: 'Bismillah Store', phone: '', address: '', areaId: 'a1' });
  });

  it('sends nothing when nothing was changed', () => {
    expect(changesOfBooking(booking(), draftOfBooking(booking()))).toEqual({});
  });

  it('sends only what was changed', () => {
    const draft = { ...draftOfBooking(booking()), cashReceived: '150', notes: '  ' };
    draft.lines = [{ ...line(), quantity: '3' }];

    expect(changesOfBooking(booking(), draft)).toEqual({
      items: [{ productId: 'p1', unitId: 'pcs', quantity: '3', unitPrice: '150', discountType: 'AMOUNT', discountValue: '0' }],
      cashReceived: '150',
      notes: null,
    });
  });

  it('sends the customer when it is another, or the new shop’s details when they differ', () => {
    const other = changesOfBooking(booking(), { ...draftOfBooking(booking()), customerId: 'c2', customerName: 'Noor Store' });
    expect(other).toEqual({ customerId: 'c2' });

    const fresh = changesOfBooking(booking(), {
      ...draftOfBooking(booking()),
      customerId: '',
      newCustomer: { name: ' Noor Store ', phone: '', address: '', areaId: 'a1' },
    });
    expect(fresh).toEqual({ newCustomer: { name: 'Noor Store', phone: null, address: null, areaId: 'a1' } });
  });
});
