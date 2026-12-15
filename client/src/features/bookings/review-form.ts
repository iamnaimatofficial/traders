import { computeTotals } from '@/features/invoices/invoice-totals';
import type { LineDiscountType } from '@/features/invoices/invoices.api';
import { sellingUnitOf } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import type { BookingDetail, BookingLine, UpdateBookingPayload } from './bookings.api';

/** The parts of a booked order the office may change before approving it. */
export interface ReviewLine {
  productId: string;
  productName: string;
  unitId: string;
  unitName: string;
  conversion: string;
  quantity: string;
  unitPrice: string;
  discountType: LineDiscountType;
  discountValue: string;
  imagePath: string | null;
}

export interface ReviewForm {
  customerId: string;
  bookerId: string | null;
  lines: ReviewLine[];
  discount: string;
  notes: string;
}

export const reviewLineOf = (line: BookingLine): ReviewLine => ({
  productId: line.productId,
  productName: line.productName,
  unitId: line.unitId,
  unitName: line.unitName,
  conversion: line.conversion,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  discountType: line.discountType,
  discountValue: line.discountValue,
  imagePath: line.imagePath,
});

export const reviewFormOf = (booking: BookingDetail): ReviewForm => ({
  customerId: booking.customerId ?? '',
  bookerId: booking.creditedBookerId,
  lines: booking.items.map(reviewLineOf),
  discount: booking.discount === '0' ? '' : booking.discount,
  notes: booking.notes ?? '',
});

export const reviewTotals = (form: ReviewForm, paid: string) => computeTotals(form.lines, form.discount, paid);

const money = (value: string) => (value.trim() === '' ? '0' : value.trim());

/** Only what differs from the booking is sent, so an untouched field is never rewritten. */
export function changesOf(booking: BookingDetail, form: ReviewForm): UpdateBookingPayload {
  const before = reviewFormOf(booking);
  const items = (lines: ReviewLine[]) =>
    lines.map((line) => ({
      productId: line.productId,
      unitId: line.unitId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountType: line.discountType,
      discountValue: money(line.discountValue),
    }));
  return {
    ...(form.customerId && form.customerId !== before.customerId ? { customerId: form.customerId } : {}),
    ...(form.bookerId !== before.bookerId ? { bookerId: form.bookerId } : {}),
    ...(JSON.stringify(items(form.lines)) === JSON.stringify(items(before.lines)) ? {} : { items: items(form.lines) }),
    ...(money(form.discount) === money(before.discount) ? {} : { discount: money(form.discount) }),
    ...(form.notes.trim() === before.notes.trim() ? {} : { notes: form.notes.trim() === '' ? null : form.notes.trim() }),
  };
}

export const hasChanges = (changes: UpdateBookingPayload): boolean => Object.keys(changes).length > 0;

/** What is wrong with the form in words that say what to do, or null. */
export function reviewProblem(form: ReviewForm): string | null {
  if (form.lines.length === 0) return 'Add at least one product, or reject the order.';
  if (form.lines.some((line) => !/^\d+(\.\d{1,3})?$/.test(line.quantity) || !(Number(line.quantity) > 0))) {
    return 'Every product needs a quantity above zero.';
  }
  if (form.lines.some((line) => !/^\d+(\.\d{1,2})?$/.test(line.unitPrice))) return 'Every product needs a price.';
  const keys = form.lines.map((line) => `${line.productId}:${line.unitId}`);
  if (new Set(keys).size !== keys.length) return 'The same product and unit is on two lines. Put them on one line.';
  return null;
}

/** Products asked for in more than is on the shelf, counting every unit of the same product together. */
export function shortStock(form: ReviewForm, products: ReadonlyMap<string, ProductOption>): string[] {
  const wanted = new Map<string, number>();
  for (const line of form.lines) {
    wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + Number(line.quantity) * Number(line.conversion));
  }
  return [...wanted].flatMap(([productId, quantity]) => {
    const product = products.get(productId);
    if (!product || !(quantity > Number(product.currentStock))) return [];
    return [`${product.name}: ${quantity} ${product.unit} ordered, ${product.currentStock} ${product.unit} in stock.`];
  });
}

/** Today's list price for a line's unit, when it differs from the line's price. */
export function changedPrice(line: ReviewLine, products: ReadonlyMap<string, ProductOption>): string | null {
  const product = products.get(line.productId);
  if (!product) return null;
  const listed = sellingUnitOf(product, line.unitId).sellingPrice;
  return Number(listed) === Number(line.unitPrice) ? null : listed;
}
