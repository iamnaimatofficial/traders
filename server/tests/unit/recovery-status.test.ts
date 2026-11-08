import type { LedgerEntryType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RECOVERY_SETTINGS } from '../../src/modules/recovery/recovery-settings.js';
import {
  ladderStepDays,
  nextReminder,
  recoveryStatus,
  type LadderSettings,
  type PauseState,
  type RecoveryEntry,
} from '../../src/modules/recovery/status.js';

/**
 * The recovery status, by naming dates. Karachi is UTC+5 all year, so every entry
 * is booked at 10:00 shop time and every check is made at 12:00 shop time.
 *
 * Amounts are signed as the ledger stores them: charges positive, payments and
 * returns negative.
 */

const ZONE = 'Asia/Karachi';
const SETTINGS: LadderSettings = DEFAULT_RECOVERY_SETTINGS;
const ACTIVE: PauseState = { paused: false, resumedAt: null };

type Row = [date: string, type: LedgerEntryType, amount: string, invoiceId?: string];

/** Entries at 10:00 local on the named dates, with ids e1, e2… in the order given. */
function ledger(rows: Row[]): RecoveryEntry[] {
  return rows.map(([date, type, amount, invoiceId], index) => ({
    id: `e${index + 1}`,
    type,
    amount,
    createdAt: new Date(`${date}T10:00:00+05:00`),
    invoiceId: invoiceId ?? null,
  }));
}

/** 12:00 local on the named date. */
const at = (date: string) => new Date(`${date}T12:00:00+05:00`);

const statusOn = (entries: RecoveryEntry[], date: string, pause: PauseState = ACTIVE) =>
  recoveryStatus(entries, SETTINGS, pause, at(date), ZONE);

const headline = (entries: RecoveryEntry[], date: string) => {
  const { status, overdueAmount, clockDate, ladderStepDue } = statusOn(entries, date);
  return { status, overdueAmount, clockDate, ladderStepDue };
};

const E1 = ledger([['2026-10-01', 'INVOICE', '1000']]);

describe('worked examples', () => {
  it('E1: one invoice runs Late, then Warning, then Needs a visit', () => {
    expect(headline(E1, '2026-10-09')).toEqual({
      status: 'LATE',
      overdueAmount: '1000.00',
      clockDate: '2026-10-01',
      ladderStepDue: 1,
    });
    expect(headline(E1, '2026-10-22')).toEqual({
      status: 'WARNING',
      overdueAmount: '1000.00',
      clockDate: '2026-10-01',
      ladderStepDue: 3,
    });
    expect(headline(E1, '2026-11-02')).toEqual({
      status: 'NEEDS_VISIT',
      overdueAmount: '1000.00',
      clockDate: '2026-10-01',
      ladderStepDue: null,
    });
  });

  it('E2: half or more paid, then a new invoice, restarts the clock', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-510'],
      ['2026-10-10', 'INVOICE', '300'],
    ]);
    expect(statusOn(entries, '2026-10-17').balance).toBe('790.00');
    expect(headline(entries, '2026-10-17')).toEqual({
      status: 'NOT_DUE',
      overdueAmount: '0.00',
      clockDate: '2026-10-10',
      ladderStepDue: null,
    });
    expect(headline(entries, '2026-10-18')).toEqual({
      status: 'LATE',
      overdueAmount: '790.00',
      clockDate: '2026-10-10',
      ladderStepDue: 1,
    });
  });

  it('E3: half paid with no new invoice keeps the clock', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-510'],
    ]);
    expect(headline(entries, '2026-10-22')).toEqual({
      status: 'WARNING',
      overdueAmount: '490.00',
      clockDate: '2026-10-01',
      ladderStepDue: 3,
    });
  });

  it('E4: under half paid does not reset, and a young charge is not asked for', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-400'],
      ['2026-10-10', 'INVOICE', '300'],
    ]);
    expect(headline(entries, '2026-10-16')).toEqual({
      status: 'LATE',
      overdueAmount: '600.00',
      clockDate: '2026-10-01',
      ladderStepDue: 2,
    });
    expect(headline(entries, '2026-10-18')).toEqual({
      status: 'LATE',
      overdueAmount: '900.00',
      clockDate: '2026-10-01',
      ladderStepDue: 2,
    });
  });

  it('E5: exactly half counts as half or more', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-500'],
      ['2026-10-10', 'INVOICE', '300'],
    ]);
    expect(headline(entries, '2026-10-18')).toEqual({
      status: 'LATE',
      overdueAmount: '800.00',
      clockDate: '2026-10-10',
      ladderStepDue: 1,
    });
  });

  it('E6: a return clears the oldest charge but never resets', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-05', 'RETURN', '-300'],
    ]);
    expect(headline(entries, '2026-10-09')).toEqual({
      status: 'LATE',
      overdueAmount: '700.00',
      clockDate: '2026-10-01',
      ladderStepDue: 1,
    });
  });

  it('E7: an advance is used up by the next invoice', () => {
    const entries = ledger([
      ['2026-10-01', 'PAYMENT', '-200'],
      ['2026-10-03', 'INVOICE', '1000'],
    ]);
    expect(headline(entries, '2026-10-11')).toEqual({
      status: 'LATE',
      overdueAmount: '800.00',
      clockDate: '2026-10-03',
      ladderStepDue: 1,
    });
  });

  it('E8: paid in full is CLEAR', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-12', 'PAYMENT', '-1000'],
    ]);
    expect(headline(entries, '2026-10-12')).toEqual({
      status: 'CLEAR',
      overdueAmount: '0.00',
      clockDate: null,
      ladderStepDue: null,
    });
  });

  it('E9: a cancelled invoice is dropped with its reversal', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000', 'inv-1'],
      ['2026-10-02', 'REVERSAL', '-1000', 'inv-1'],
    ]);
    expect(headline(entries, '2026-10-20')).toEqual({
      status: 'CLEAR',
      overdueAmount: '0.00',
      clockDate: null,
      ladderStepDue: null,
    });
  });
});

describe('recoveryStatus', () => {
  it('step days follow the settings', () => {
    expect(ladderStepDays(SETTINGS)).toEqual([8, 15, 19, 23, 27, 31]);
    expect(
      ladderStepDays({ ...SETTINGS, agreedDays: 10, reminder2Day: 14, repeatEveryDays: 3, maxReminders: 4 }),
    ).toEqual([11, 14, 17, 20]);
  });

  it('picks the latest step reached', () => {
    expect(statusOn(E1, '2026-10-19').ladderStepDue).toBe(2); // day 18
    expect(statusOn(E1, '2026-10-20').ladderStepDue).toBe(3); // day 19 is step 3
    expect(statusOn(E1, '2026-10-31').ladderStepDue).toBe(5); // day 30
    expect(statusOn(E1, '2026-11-01').ladderStepDue).toBe(6); // day 31
    const dayAfterLastStep = statusOn(E1, '2026-11-02');
    expect(dayAfterLastStep.status).toBe('NEEDS_VISIT');
    expect(dayAfterLastStep.ladderStepDue).toBeNull();
  });

  it('keeps the status while paused, and reports paused', () => {
    const result = statusOn(E1, '2026-10-22', { paused: true, resumedAt: null });
    expect(result.status).toBe('WARNING');
    expect(result.paused).toBe(true);
  });

  it('starts a resumed ladder on the resume day', () => {
    const resumed: PauseState = { paused: false, resumedAt: at('2026-11-05') };
    // Steps fall on 5, 9, 13, 17, 21 and 25 Nov.
    const first = statusOn(E1, '2026-11-05', resumed);
    expect(first).toMatchObject({
      status: 'WARNING',
      ladder: { kind: 'RESUMED', resumeDate: '2026-11-05' },
      ladderStepDue: 1,
    });
    expect(statusOn(E1, '2026-11-09', resumed).ladderStepDue).toBe(2);
    expect(statusOn(E1, '2026-11-25', resumed)).toMatchObject({ status: 'WARNING', ladderStepDue: 6 });
    expect(statusOn(E1, '2026-11-26', resumed)).toMatchObject({
      status: 'NEEDS_VISIT',
      ladder: { kind: 'RESUMED', resumeDate: '2026-11-05' },
      ladderStepDue: null,
    });
  });

  it('ignores a resume made before the main ladder ended', () => {
    const early: PauseState = { paused: false, resumedAt: at('2026-10-20') };
    expect(statusOn(E1, '2026-11-05', early)).toMatchObject({ status: 'NEEDS_VISIT', ladder: { kind: 'MAIN' } });
  });

  it('ignores a resume made before a reset', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-11-06', 'PAYMENT', '-600'],
      ['2026-11-10', 'INVOICE', '300'],
    ]);
    const resumed: PauseState = { paused: false, resumedAt: at('2026-11-05') };
    const result = recoveryStatus(entries, SETTINGS, resumed, at('2026-11-18'), ZONE);
    expect(result).toMatchObject({ status: 'LATE', clockDate: '2026-11-10', ladder: { kind: 'MAIN' }, ladderStepDue: 1 });
  });

  it('treats a clock date in the future as today', () => {
    const entries = ledger([['2026-10-10', 'INVOICE', '1000']]);
    const result = statusOn(entries, '2026-10-09');
    expect(result).toMatchObject({ status: 'NOT_DUE', daysSinceClock: 0, daysLate: 0, clockDate: '2026-10-09' });
  });

  it('calls an advance CLEAR', () => {
    const result = statusOn(ledger([['2026-10-01', 'PAYMENT', '-500']]), '2026-10-20');
    expect(result).toMatchObject({
      status: 'CLEAR',
      balance: '-500.00',
      overdueAmount: '0.00',
      clockDate: null,
      dueDate: null,
      ladder: null,
    });
  });

  it('does not let a return or an adjustment trigger a reset', () => {
    for (const credit of ['RETURN', 'ADJUSTMENT'] as const) {
      const entries = ledger([
        ['2026-10-01', 'INVOICE', '1000'],
        ['2026-10-05', credit, '-600'],
        ['2026-10-10', 'INVOICE', '300'],
      ]);
      expect(statusOn(entries, '2026-10-20').clockDate).toBe('2026-10-01');
    }
  });

  it('needs a new qualifying payment before a second reset', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-510'],
      ['2026-10-10', 'INVOICE', '300'], // reset to 10 Oct
      ['2026-10-12', 'INVOICE', '200'], // no new payment: no reset
    ]);
    expect(headline(entries, '2026-10-18')).toMatchObject({ clockDate: '2026-10-10', overdueAmount: '790.00' });

    const paidAgain = ledger([
      ['2026-10-01', 'INVOICE', '1000'],
      ['2026-10-08', 'PAYMENT', '-510'],
      ['2026-10-10', 'INVOICE', '300'],
      ['2026-10-12', 'INVOICE', '200'],
      ['2026-10-20', 'PAYMENT', '-495'], // exactly half of 990
      ['2026-10-22', 'INVOICE', '100'],
    ]);
    expect(statusOn(paidAgain, '2026-10-25').clockDate).toBe('2026-10-22');
  });

  it('drops a cancelled sale together with the payment taken on it', () => {
    const entries = ledger([
      ['2026-10-01', 'INVOICE', '500'],
      ['2026-10-02', 'INVOICE', '1000', 'inv-2'],
      ['2026-10-02', 'PAYMENT', '-400', 'inv-2'],
      ['2026-10-03', 'REVERSAL', '-1000', 'inv-2'],
      ['2026-10-03', 'REVERSAL', '400', 'inv-2'],
    ]);
    expect(statusOn(entries, '2026-10-20')).toMatchObject({ balance: '500.00', overdueAmount: '500.00', clockDate: '2026-10-01' });
  });

  it('uses a positive REVERSAL it cannot pair as a charge', () => {
    const entries = ledger([['2026-10-01', 'REVERSAL', '200', 'inv-gone']]);
    expect(statusOn(entries, '2026-10-09')).toMatchObject({
      status: 'LATE',
      balance: '200.00',
      overdueAmount: '200.00',
      clockDate: '2026-10-01',
    });
  });

  it('orders entries by createdAt then id, whatever order they arrive in', () => {
    // The payment and the invoice share an instant; the id puts the payment first,
    // so the invoice resets the clock.
    const sameInstant = new Date('2026-10-08T10:00:00+05:00');
    const entries: RecoveryEntry[] = [
      { id: 'b', type: 'INVOICE', amount: '300', createdAt: sameInstant, invoiceId: null },
      { id: 'a', type: 'PAYMENT', amount: '-600', createdAt: sameInstant, invoiceId: null },
      ...ledger([['2026-10-01', 'INVOICE', '1000']]),
    ];
    const result = statusOn(entries, '2026-10-20');
    expect(result).toMatchObject({ clockDate: '2026-10-08', overdueAmount: '700.00' });
    expect(entries[0]?.id).toBe('b'); // the caller's array is left as it was
  });

  it('reports the due date and days late', () => {
    expect(statusOn(E1, '2026-10-22')).toMatchObject({ dueDate: '2026-10-08', daysSinceClock: 21, daysLate: 14 });
  });
});

describe('nextReminder', () => {
  it('gives the due step today when not yet queued, else the next step date', () => {
    const late = statusOn(E1, '2026-10-09');
    expect(nextReminder(late, SETTINGS, '2026-10-09', [])).toEqual({ step: 1, date: '2026-10-09' });
    expect(nextReminder(late, SETTINGS, '2026-10-09', [1])).toEqual({ step: 2, date: '2026-10-16' });

    const resumed = statusOn(E1, '2026-11-05', { paused: false, resumedAt: at('2026-11-05') });
    expect(nextReminder(resumed, SETTINGS, '2026-11-05', [1])).toEqual({ step: 2, date: '2026-11-09' });

    const lastStep = statusOn(E1, '2026-11-01');
    expect(nextReminder(lastStep, SETTINGS, '2026-11-01', [6])).toBeNull();
  });

  it('is null when CLEAR, NOT_DUE, NEEDS_VISIT or paused', () => {
    const clear = statusOn(ledger([['2026-10-01', 'PAYMENT', '-500']]), '2026-10-09');
    const notDue = statusOn(E1, '2026-10-05');
    const needsVisit = statusOn(E1, '2026-11-02');
    const paused = statusOn(E1, '2026-10-09', { paused: true, resumedAt: null });

    expect(nextReminder(clear, SETTINGS, '2026-10-09', [])).toBeNull();
    expect(nextReminder(notDue, SETTINGS, '2026-10-05', [])).toBeNull();
    expect(nextReminder(needsVisit, SETTINGS, '2026-11-02', [])).toBeNull();
    expect(nextReminder(paused, SETTINGS, '2026-10-09', [])).toBeNull();
  });
});
