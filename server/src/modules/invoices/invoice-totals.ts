import { Prisma } from '@prisma/client';
import type { LineDiscountType } from '@prisma/client';
import { unprocessable } from '../../utils/app-error.js';
import { toDecimal } from '../../utils/numeric.js';

/**
 * Invoice arithmetic.
 *
 * Kept pure and free of database access so it can be exercised exhaustively in
 * unit tests. Everything is `Prisma.Decimal`: a line total of 3 × 125.5 has to be
 * 376.5 exactly, not 376.50000000000006.
 *
 * The browser computes the same figures for immediate display, but this is the
 * only calculation that is ever persisted. Totals sent by a client are ignored.
 *
 * The hierarchy, which the screen, the stored invoice and the PDF all share:
 *
 *   line subtotal   = quantity × unit price
 *   line discount   = a percentage of the line subtotal, or a fixed amount
 *   line total      = line subtotal − line discount
 *   subtotal        = Σ line subtotals
 *   item discount   = Σ line discounts
 *   total           = subtotal − item discount − invoice discount
 *   credit          = total − paid
 */

export interface TotalsLineInput {
  quantity: string;
  unitPrice: string;
  /** Defaults to a fixed amount of zero. */
  discountType?: LineDiscountType;
  discountValue?: string;
}

export interface TotalsLineResult {
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  lineSubtotal: Prisma.Decimal;
  discountType: LineDiscountType;
  /** As entered: a percentage or an amount, per `discountType`. */
  discountValue: Prisma.Decimal;
  /** The money actually taken off the line. */
  discount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

export interface InvoiceTotals {
  lines: TotalsLineResult[];
  subtotal: Prisma.Decimal;
  itemDiscount: Prisma.Decimal;
  discount: Prisma.Decimal;
  total: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditAmount: Prisma.Decimal;
}

/** Money is stored at two decimal places, so every derived amount is rounded there. */
const MONEY_DP = 2;
const HUNDRED = new Prisma.Decimal(100);

function money(value: Prisma.Decimal): Prisma.Decimal {
  // ROUND_HALF_UP matches how a person totals a receipt by hand.
  return value.toDecimalPlaces(MONEY_DP, Prisma.Decimal.ROUND_HALF_UP);
}

function lineOf(item: TotalsLineInput, index: number): TotalsLineResult {
  const quantity = toDecimal(item.quantity);
  const unitPrice = toDecimal(item.unitPrice);

  if (quantity.lte(0)) {
    throw unprocessable(`Line ${index + 1}: quantity must be greater than zero.`, {
      fieldErrors: { [`items.${index}.quantity`]: ['Quantity must be greater than zero.'] },
    });
  }
  if (unitPrice.lt(0)) {
    throw unprocessable(`Line ${index + 1}: price cannot be negative.`, {
      fieldErrors: { [`items.${index}.unitPrice`]: ['Price cannot be negative.'] },
    });
  }

  const lineSubtotal = money(quantity.mul(unitPrice));

  const discountType = item.discountType ?? 'AMOUNT';
  const discountValue = money(toDecimal(item.discountValue ?? '0'));
  if (discountValue.lt(0)) {
    throw unprocessable(`Line ${index + 1}: discount cannot be negative.`, {
      fieldErrors: { [`items.${index}.discountValue`]: ['Discount cannot be negative.'] },
    });
  }

  let discount: Prisma.Decimal;
  if (discountType === 'PERCENT') {
    if (discountValue.gt(HUNDRED)) {
      throw unprocessable(`Line ${index + 1}: discount cannot be more than 100%.`, {
        fieldErrors: { [`items.${index}.discountValue`]: ['Discount cannot be more than 100%.'] },
      });
    }
    discount = money(lineSubtotal.mul(discountValue).div(HUNDRED));
  } else {
    discount = discountValue;
  }

  // A discount larger than the line would make the line total negative — a
  // refund disguised as a sale. Refused rather than clamped so the operator
  // sees the figure they typed was wrong.
  if (discount.gt(lineSubtotal)) {
    throw unprocessable(`Line ${index + 1}: discount cannot be greater than the line subtotal.`, {
      fieldErrors: { [`items.${index}.discountValue`]: ['Discount cannot be greater than the line subtotal.'] },
    });
  }

  return {
    quantity,
    unitPrice,
    lineSubtotal,
    discountType,
    discountValue,
    discount,
    lineTotal: lineSubtotal.sub(discount),
  };
}

export function calculateInvoiceTotals(
  items: readonly TotalsLineInput[],
  discountInput: string,
  paidAmountInput: string,
  options: {
    /**
     * Allow an invoice with no lines, totalling zero.
     *
     * Only a draft may be empty — it is where a bill starts, before the lines
     * have been read out. The guard is not removed, only handed to the caller,
     * because a *posted* sale of nothing is still a bug and the draft has to
     * pass this same check again when it is posted.
     */
    allowEmpty?: boolean;
  } = {},
): InvoiceTotals {
  if (items.length === 0 && !options.allowEmpty) {
    throw unprocessable('Add at least one item to the invoice.', {
      fieldErrors: { items: ['Add at least one item to the invoice.'] },
    });
  }

  const lines = items.map(lineOf);

  // Sums of the rounded line figures, so the invoice adds up exactly as
  // printed. Summing unrounded products first would leave the document showing
  // figures that do not reconcile with its own total.
  const subtotal = lines.reduce((sum, line) => sum.add(line.lineSubtotal), new Prisma.Decimal(0));
  const itemDiscount = lines.reduce((sum, line) => sum.add(line.discount), new Prisma.Decimal(0));
  const afterItemDiscounts = subtotal.sub(itemDiscount);

  const discount = money(toDecimal(discountInput));
  if (discount.lt(0)) {
    throw unprocessable('Discount cannot be negative.', { fieldErrors: { discount: ['Discount cannot be negative.'] } });
  }
  if (discount.gt(afterItemDiscounts)) {
    throw unprocessable('Discount cannot be greater than the subtotal.', {
      fieldErrors: { discount: ['Discount cannot be greater than the subtotal.'] },
    });
  }

  const total = afterItemDiscounts.sub(discount);

  const paidAmount = money(toDecimal(paidAmountInput));
  if (paidAmount.lt(0)) {
    throw unprocessable('Paid amount cannot be negative.', {
      fieldErrors: { paidAmount: ['Paid amount cannot be negative.'] },
    });
  }
  if (paidAmount.gt(total)) {
    // Overpayment is refused rather than silently becoming customer credit;
    // the plan does not define an advance-payment policy, so none is invented.
    throw unprocessable('Paid amount cannot be greater than the invoice total.', {
      fieldErrors: { paidAmount: ['Paid amount cannot be greater than the invoice total.'] },
    });
  }

  return { lines, subtotal, itemDiscount, discount, total, paidAmount, creditAmount: total.sub(paidAmount) };
}

/** Formats the sequential number using the configured prefix, e.g. `NT-000042`. */
export function formatInvoiceNumber(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(6, '0')}`;
}

/**
 * The prefix drafts are numbered under, e.g. `DRAFT-000004`.
 *
 * Fixed rather than configurable, and deliberately not the business's invoice
 * prefix: a draft number is a handle for an unfinished document, not an entry in
 * the invoice book, and the two must never be mistaken for each other on a
 * screen or in a conversation. A draft is issued a real number from the
 * configured prefix at the moment it is posted.
 */
export const DRAFT_NUMBER_PREFIX = 'DRAFT-';

/** Formats a draft's sequential number, e.g. `DRAFT-000004`. */
export function formatDraftNumber(sequence: number): string {
  return `${DRAFT_NUMBER_PREFIX}${String(sequence).padStart(6, '0')}`;
}
