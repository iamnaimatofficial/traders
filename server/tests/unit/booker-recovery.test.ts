import { describe, expect, it } from 'vitest';
import { recoveredByBooker } from '../../src/modules/recovery/booker-recovery.js';
import type { BookerLedgerEntry } from '../../src/modules/recovery/booker-recovery.js';

/**
 * Which booker recovered money belongs to, by walking one customer's ledger.
 *
 * Amounts are signed as the ledger stores them. A sale is its credit, named for
 * its booker; a receipt is negative, and `counted` when it falls in the period.
 */

const sale = (credit: string, bookerId: string | null): BookerLedgerEntry => ({ amount: credit, bookerId, counted: false });
const receipt = (amount: string, counted = true): BookerLedgerEntry => ({ amount: `-${amount}`, bookerId: null, counted });
/** An opening balance, an upward adjustment: owed, but no invoice names a booker for it. */
const owedToNobody = (amount: string): BookerLedgerEntry => ({ amount, bookerId: null, counted: false });
/** A return or a downward adjustment: lowers the balance, but is not money coming back. */
const returned = (amount: string): BookerLedgerEntry => ({ amount: `-${amount}`, bookerId: null, counted: false });

/** Rupees per booker, from the paisa the walk returns. */
const rupees = (entries: BookerLedgerEntry[]) =>
  Object.fromEntries([...recoveredByBooker(entries)].map(([booker, paisa]) => [booker ?? 'nobody', paisa / 100]));

describe('recoveredByBooker', () => {
  it("credits a receipt to the booker named on the sale it pays, not the customer's other booker", () => {
    expect(rupees([sale('4000', 'imran'), receipt('1200')])).toEqual({ imran: 1200 });
  });

  it('pays the oldest credit first, splitting a receipt across two bookers', () => {
    expect(rupees([sale('4000', 'imran'), sale('3000', 'zubair'), receipt('5000')])).toEqual({ imran: 4000, zubair: 1000 });
  });

  it('remembers what earlier receipts already paid, even outside the period', () => {
    // Last month's receipt cleared Imran's sale, so this month's pays Zubair's.
    expect(rupees([sale('4000', 'imran'), sale('3000', 'zubair'), receipt('4000', false), receipt('2000')])).toEqual({
      zubair: 2000,
    });
  });

  it('lets a return clear credit without counting it as money recovered', () => {
    expect(rupees([sale('4000', 'imran'), sale('3000', 'zubair'), returned('4000'), receipt('1000')])).toEqual({
      zubair: 1000,
    });
  });

  it('keeps money an opening balance was owed under nobody', () => {
    // The opening balance is older, so it is paid first; then Imran's sale.
    expect(rupees([owedToNobody('500'), sale('4000', 'imran'), receipt('1500')])).toEqual({ nobody: 500, imran: 1000 });
  });

  it('keeps money a counter sale was owed under nobody', () => {
    expect(rupees([sale('2000', null), receipt('2000')])).toEqual({ nobody: 2000 });
  });

  it('credits an advance to the booker of the sale it later pays for', () => {
    expect(rupees([receipt('3000'), sale('2000', 'imran')])).toEqual({ imran: 2000, nobody: 1000 });
  });

  it('keeps an advance nothing has been bought against under nobody', () => {
    expect(rupees([sale('1000', 'imran'), receipt('2500')])).toEqual({ imran: 1000, nobody: 1500 });
  });

  it('counts nothing when no receipt falls in the period', () => {
    expect(rupees([sale('4000', 'imran'), receipt('1200', false)])).toEqual({});
  });

  it('keeps paisa exact', () => {
    expect(rupees([sale('0.10', 'imran'), sale('0.20', 'zubair'), receipt('0.30')])).toEqual({ imran: 0.1, zubair: 0.2 });
  });
});
