import { Prisma } from '@prisma/client';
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
 */

export interface TotalsLineInput {
  quantity: string;
  unitPrice: string;
}

export interface TotalsLineResult {
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

export interface InvoiceTotals {
  lines: TotalsLineResult[];
  subtotal: Prisma.Decimal;
  discount: Prisma.Decimal;
  total: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditAmount: Prisma.Decimal;
}

/** Money is stored at two decimal places, so every derived amount is rounded there. */
const MONEY_DP = 2;

function money(value: Prisma.Decimal): Prisma.Decimal {
  // ROUND_HALF_UP matches how a person totals a receipt by hand.
  return value.toDecimalPlaces(MONEY_DP, Prisma.Decimal.ROUND_HALF_UP);
}

export function calculateInvoiceTotals(
  items: readonly TotalsLineInput[],
  discountInput: string,
  paidAmountInput: string,
): InvoiceTotals {
  if (items.length === 0) {
    throw unprocessable('Add at least one item to the invoice.', {
      fieldErrors: { items: ['Add at least one item to the invoice.'] },
    });
  }

  const lines: TotalsLineResult[] = items.map((item, index) => {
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

    return { quantity, unitPrice, lineTotal: money(quantity.mul(unitPrice)) };
  });

  // The subtotal is the sum of the rounded line totals, so the invoice adds up
  // exactly as printed. Summing unrounded products first would leave the
  // document showing figures that do not reconcile with its own total.
  const subtotal = lines.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0));

  const discount = money(toDecimal(discountInput));
  if (discount.lt(0)) {
    throw unprocessable('Discount cannot be negative.', { fieldErrors: { discount: ['Discount cannot be negative.'] } });
  }
  if (discount.gt(subtotal)) {
    throw unprocessable('Discount cannot be greater than the subtotal.', {
      fieldErrors: { discount: ['Discount cannot be greater than the subtotal.'] },
    });
  }

  const total = subtotal.sub(discount);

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

  return { lines, subtotal, discount, total, paidAmount, creditAmount: total.sub(paidAmount) };
}

/** Formats the sequential number using the configured prefix, e.g. `NT-000042`. */
export function formatInvoiceNumber(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(6, '0')}`;
}
