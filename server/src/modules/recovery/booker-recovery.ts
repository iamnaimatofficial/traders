import { toDecimal } from '../../utils/numeric.js';

/**
 * Which order booker each rupee of recovery belongs to.
 *
 * A sale, and the credit left on it, belong to the booker named on the invoice:
 * whoever's route the customer sits on, and whoever keyed the invoice in. Money
 * the customer pays back follows the same name. It counts for the booker whose
 * credit it pays off, whoever recorded the receipt.
 *
 * A receipt is taken against the customer's balance rather than one invoice, so
 * it is matched to invoices the way the recovery engine ages debt (`status.ts`):
 * first in, first out. It pays the oldest credit still open, and money left over
 * pays the next sale made on credit. Returns and downward adjustments clear
 * credit in the same order but are not money coming back, so they count for
 * nobody; they only change which credit the next receipt meets.
 *
 * One departure from the engine: money taken at the counter with a sale pays
 * that sale, so an invoice comes in as its credit alone and the till payment is
 * left out. The engine lets a till payment clear older debt first, which is
 * right for how late an account is, but here it would hand one booker's counter
 * takings to another booker's old credit.
 *
 * Credit no invoice names a booker for (an opening balance, an upward
 * adjustment, a counter sale) belongs to nobody, and so does an advance nothing
 * has been bought against yet. That money is kept under `null`, so the totals
 * still add up to every receipt counted.
 *
 * Pure: no database, no clock. Money is handled in integer paisa.
 */

export interface BookerLedgerEntry {
  /** Signed as the ledger stores it: what raises the balance is positive, what lowers it negative. */
  amount: string;
  /** For a sale: the booker named on the invoice. Null for every other entry. */
  bookerId: string | null;
  /** A receipt whose money is being counted: one dated inside the period asked about. */
  counted: boolean;
}

const toPaisa = (amount: string) => toDecimal(amount).mul(100).toNumber();

/**
 * Adds one customer's recovered paisa, per booker, into `into`. The entries must
 * be that customer's whole ledger in order, since an old receipt decides which
 * credit a new one meets.
 */
export function addRecoveredByBooker(entries: BookerLedgerEntry[], into: Map<string | null, number>): void {
  const owed: { bookerId: string | null; paisa: number }[] = [];
  const ahead: { counted: boolean; paisa: number }[] = [];
  const credit = (bookerId: string | null, paisa: number) => into.set(bookerId, (into.get(bookerId) ?? 0) + paisa);

  for (const entry of entries) {
    const amount = toPaisa(entry.amount);

    if (amount > 0) {
      // Money paid ahead pays for the next sale the moment it is made.
      let left = amount;
      while (left > 0 && ahead.length > 0) {
        const advance = ahead[0]!;
        const taken = Math.min(advance.paisa, left);
        if (advance.counted) credit(entry.bookerId, taken);
        advance.paisa -= taken;
        left -= taken;
        if (advance.paisa === 0) ahead.shift();
      }
      if (left > 0) owed.push({ bookerId: entry.bookerId, paisa: left });
    } else if (amount < 0) {
      // The oldest credit still open is paid first.
      let left = -amount;
      while (left > 0 && owed.length > 0) {
        const oldest = owed[0]!;
        const taken = Math.min(oldest.paisa, left);
        if (entry.counted) credit(oldest.bookerId, taken);
        oldest.paisa -= taken;
        left -= taken;
        if (oldest.paisa === 0) owed.shift();
      }
      if (left > 0) ahead.push({ counted: entry.counted, paisa: left });
    }
  }

  // Money that came in but has not paid anyone's credit yet.
  for (const advance of ahead) if (advance.counted) credit(null, advance.paisa);
}

/** One customer's recovered paisa per booker. A convenience over `addRecoveredByBooker`. */
export function recoveredByBooker(entries: BookerLedgerEntry[]): Map<string | null, number> {
  const into = new Map<string | null, number>();
  addRecoveredByBooker(entries, into);
  return into;
}
