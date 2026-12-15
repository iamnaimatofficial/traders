import { computeTotals } from '@/features/invoices/invoice-totals';
import type { LineDiscountType } from '@/features/invoices/invoices.api';
import type { CreateBookingPayload } from './bookings.api';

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
  notes: string;
}

export const emptyDraft = (): OrderDraft => ({
  customerId: '',
  customerName: '',
  newCustomer: null,
  lines: [],
  discount: '',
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
    notes: blankToNull(draft.notes),
    bookedAt,
  };
}
