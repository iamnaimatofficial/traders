import { computeTotals } from '@/features/invoices/invoice-totals';
import type { LineDiscountType } from '@/features/invoices/invoices.api';
import type { BookingDetail, CreateBookingPayload, NewCustomerPayload, UpdateBookingPayload } from './bookings.api';

/**
 * The order being taken, before it is sent.
 *
 * Plain data, so it can be kept on the device as it is typed and survive the
 * app being closed halfway through a shop visit.
 */

export interface CartLine {
  productId: string;
  productName: string;
  unitId: string;
  unitName: string;
  /** Base units in one of this unit. */
  conversion: string;
  quantity: string;
  /** The list price of the unit. A booker sees it and cannot change it. */
  unitPrice: string;
  discountType: LineDiscountType;
  discountValue: string;
  imagePath: string | null;
}

export interface NewCustomerDraft {
  name: string;
  phone: string;
  address: string;
  areaId: string;
}

export interface OrderDraft {
  customerId: string;
  /** Kept with the id so a saved order can be named without the customer list. */
  customerName: string;
  newCustomer: NewCustomerDraft | null;
  lines: CartLine[];
  discount: string;
  /** Cash taken from the shop, as typed. */
  cashReceived: string;
  notes: string;
}

export const emptyDraft = (): OrderDraft => ({
  customerId: '',
  customerName: '',
  newCustomer: null,
  lines: [],
  discount: '',
  cashReceived: '',
  notes: '',
});

export const sameLine = (a: Pick<CartLine, 'productId' | 'unitId'>, b: Pick<CartLine, 'productId' | 'unitId'>) =>
  a.productId === b.productId && a.unitId === b.unitId;

/** Quantities hold three decimals, the same as the database. */
const addQuantities = (a: string, b: string): string => String(Math.round((Number(a) + Number(b)) * 1000) / 1000);

/** One line per product and unit: adding the same again adds to the quantity. */
export function addToCart(lines: CartLine[], line: CartLine): CartLine[] {
  if (!lines.some((existing) => sameLine(existing, line))) return [...lines, line];
  return lines.map((existing) =>
    sameLine(existing, line)
      ? {
          ...line,
          quantity: addQuantities(existing.quantity, line.quantity),
          // A discount typed this time replaces the earlier one; none keeps it.
          ...(Number(line.discountValue) > 0
            ? {}
            : { discountType: existing.discountType, discountValue: existing.discountValue }),
        }
      : existing,
  );
}

export function cartTotals(draft: Pick<OrderDraft, 'lines' | 'discount'>) {
  return computeTotals(draft.lines, draft.discount, '0');
}

export const customerNameOf = (draft: OrderDraft): string => draft.newCustomer?.name.trim() || draft.customerName;

/** Why the order cannot be sent yet, in words that say what to do; null when it can. */
export function cartProblem(draft: OrderDraft, needsArea: boolean): string | null {
  if (draft.newCustomer) {
    if (draft.newCustomer.name.trim().length < 2) return 'Enter the new customer’s name.';
    if (needsArea && !draft.newCustomer.areaId) return 'Choose the new customer’s area.';
  } else if (!draft.customerId) {
    return 'Choose a customer, or add a new one.';
  }
  if (draft.lines.length === 0) return 'Add at least one product.';
  if (draft.lines.some((line) => !(Number(line.quantity) > 0))) return 'Every product needs a quantity above zero.';
  const gross = cartTotals({ lines: draft.lines, discount: '' });
  if (Number(draft.discount || 0) > Number(gross.total)) return 'The discount is larger than the order.';
  const cash = Number(draft.cashReceived.trim() || 0);
  if (!(cash >= 0)) return 'Cash received must be an amount of 0 or more.';
  if (cash > Number(cartTotals(draft).total)) return 'Cash received is more than the order total.';
  return null;
}

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

export function toBookingPayload(draft: OrderDraft, clientRequestId: string, bookedAt: string): CreateBookingPayload {
  return {
    clientRequestId,
    ...(draft.newCustomer
      ? {
          newCustomer: {
            name: draft.newCustomer.name.trim(),
            phone: blankToNull(draft.newCustomer.phone),
            address: blankToNull(draft.newCustomer.address),
            areaId: draft.newCustomer.areaId || null,
          },
        }
      : { customerId: draft.customerId }),
    items: draft.lines.map((line) => ({
      productId: line.productId,
      unitId: line.unitId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountType: line.discountType,
      discountValue: line.discountValue.trim() === '' ? '0' : line.discountValue.trim(),
    })),
    discount: draft.discount.trim() === '' ? '0' : draft.discount.trim(),
    cashReceived: draft.cashReceived.trim() === '' ? '0' : draft.cashReceived.trim(),
    notes: blankToNull(draft.notes),
    bookedAt,
  };
}

const moneyText = (value: string): string => (value.trim() === '' ? '0' : String(Number(value)));

const newCustomerPayload = (customer: NewCustomerDraft): NewCustomerPayload => ({
  name: customer.name.trim(),
  phone: blankToNull(customer.phone),
  address: blankToNull(customer.address),
  areaId: customer.areaId || null,
});

const itemPayloads = (lines: CartLine[]) =>
  lines.map((line) => ({
    productId: line.productId,
    unitId: line.unitId,
    quantity: String(Number(line.quantity)),
    unitPrice: line.unitPrice,
    discountType: line.discountType,
    discountValue: moneyText(line.discountValue),
  }));

/** An order that was sent, opened as a draft to change: its lines at the price they were booked at. */
export function draftOfBooking(booking: BookingDetail): OrderDraft {
  return {
    customerId: booking.customerId ?? '',
    customerName: booking.customerName,
    newCustomer: booking.newCustomer
      ? {
          name: booking.newCustomer.name,
          phone: booking.newCustomer.phone ?? '',
          address: booking.newCustomer.address ?? '',
          areaId: booking.newCustomer.areaId ?? '',
        }
      : null,
    lines: booking.items.map((item) => ({
      productId: item.productId,
      productName: item.productName,
      unitId: item.unitId,
      unitName: item.unitName,
      conversion: item.conversion,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountType: item.discountType,
      discountValue: item.discountValue,
      imagePath: item.imagePath,
    })),
    discount: Number(booking.discount) > 0 ? booking.discount : '',
    cashReceived: Number(booking.cashReceived) > 0 ? booking.cashReceived : '',
    notes: booking.notes ?? '',
  };
}

/** Only what differs from the order as saved, so an untouched part is never rewritten. */
export function changesOfBooking(booking: BookingDetail, draft: OrderDraft): UpdateBookingPayload {
  const before = draftOfBooking(booking);
  const customer = draft.newCustomer
    ? JSON.stringify(newCustomerPayload(draft.newCustomer)) ===
      JSON.stringify(before.newCustomer ? newCustomerPayload(before.newCustomer) : null)
      ? {}
      : { newCustomer: newCustomerPayload(draft.newCustomer) }
    : draft.customerId === before.customerId
      ? {}
      : { customerId: draft.customerId };

  return {
    ...customer,
    ...(JSON.stringify(itemPayloads(draft.lines)) === JSON.stringify(itemPayloads(before.lines))
      ? {}
      : { items: itemPayloads(draft.lines) }),
    ...(moneyText(draft.discount) === moneyText(before.discount) ? {} : { discount: moneyText(draft.discount) }),
    ...(moneyText(draft.cashReceived) === moneyText(before.cashReceived)
      ? {}
      : { cashReceived: moneyText(draft.cashReceived) }),
    ...(draft.notes.trim() === before.notes.trim() ? {} : { notes: blankToNull(draft.notes) }),
  };
}
