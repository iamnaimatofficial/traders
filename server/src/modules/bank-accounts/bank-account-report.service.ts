import { PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { cashMethods } from '../payment-methods/payment-method.service.js';
import { paymentSelect, toView } from '../payments/payment.service.js';
import type { PaymentView } from '../payments/payment.service.js';
import { listBankAccounts } from './bank-account.service.js';
import type { BankAccountView } from './bank-account.service.js';
import type { BankAccountPaymentsQuery, BankAccountSummaryQuery } from './bank-account.schema.js';

/**
 * What went through each bank account.
 *
 * Only what the app has seen: money received from customers and money paid to
 * suppliers, as counts and totals. There is deliberately no balance — the app
 * knows no opening balance and nothing about charges, interest or cheques that
 * have not cleared, so any figure it showed would be a guess presented as the
 * bank's number.
 */

/** The `:id` that stands for the payments no account was recorded against. */
const NOT_RECORDED_ID = 'none';

/**
 * Non-cash money that names no account — a bank payment from before accounts
 * existed, or one taken while the shop had none set up.
 *
 * Cash is excluded because it never goes into a bank, so "no account" is the
 * right answer for it rather than a gap in the books. What counts as cash
 * mirrors the cash book (`isCashMethod` in the cash service), so a payment is
 * never cash there and a gap here, or the other way round:
 *
 *  - a payment linked to a method (`paymentMethodId` set) is cash when that
 *    method is flagged `isCash`;
 *  - an older payment linked to none is cash when its method text matches a cash
 *    method's name, ignoring case ("cash" for "Cash"). `paymentMethod` is
 *    trimmed on every write, so the cash book's `btrim` has nothing to remove
 *    here and the comparison needs no more than the case folding;
 *  - any other unlinked text, such as "Cheque", is not cash — the stance
 *    `resolveBankAccount` takes when the payment is recorded.
 *
 * The one definition both the summary's row and the list behind it use, so the
 * count on the card is the number of rows the card opens.
 */
async function notRecorded(): Promise<Prisma.PaymentWhereInput> {
  const { names } = await cashMethods();

  return {
    bankAccountId: null,
    OR: [{ paymentMethodId: null }, { method: { isCash: false } }],
    // With no cash method configured nothing is cash by name, and an empty `in`
    // would only add noise to the query.
    ...(names.length > 0
      ? { NOT: { paymentMethodId: null, paymentMethod: { in: names.map((name) => name.trim()), mode: 'insensitive' } } }
      : {}),
  };
}

/**
 * The payments inside a range of local shop dates.
 *
 * The same handling as the payment log (`paymentScope`): the dates are read in
 * the business time zone and become a half-open pair of UTC instants, so a
 * payment at 23:30 on the closing day is inside and one at 00:10 the day after
 * is not.
 */
async function inRange(query: { dateFrom?: string; dateTo?: string }): Promise<Prisma.PaymentWhereInput> {
  const { start, end } = localDateBounds(query.dateFrom, query.dateTo, await getBusinessTimezone());
  return start || end ? { date: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {};
}

/**
 * A total as a string with its two decimals, the scale of the `amount` column.
 *
 * Not `decimalToString`: that is `Decimal.toString()`, which drops trailing zeros
 * (`1500.00` becomes `1500`). The summary promises `'1500.00'`, and a quiet
 * account's `'0.00'`, so every total has the same shape whatever it adds up to.
 */
function money(value: Prisma.Decimal | null | undefined): string {
  return (value ?? new Prisma.Decimal(0)).toFixed(2);
}

export interface BankAccountSummaryRow {
  /** Null is the "Not recorded" row. */
  account: BankAccountView | null;
  /** Payments from customers. */
  receivedCount: number;
  receivedTotal: string;
  /** Payments to suppliers. */
  paidOutCount: number;
  paidOutTotal: string;
}

/**
 * One row per account for a range of dates, then a "Not recorded" row when there
 * are payments to put in it.
 *
 * Every active account is listed, quiet or not — the shop wants to see that an
 * account took nothing this month. An inactive account is listed only when it
 * has payments in the range, since a closed account with nothing to report is
 * only clutter.
 *
 * One grouped query reads every payment's account and direction. Around it are
 * three small reads: the shop's time zone, its cash method names, and the
 * accounts themselves.
 */
export async function getBankAccountSummary(query: BankAccountSummaryQuery): Promise<BankAccountSummaryRow[]> {
  const [range, unrecorded] = await Promise.all([inRange(query), notRecorded()]);

  const [groups, accounts] = await Promise.all([
    prisma.payment.groupBy({
      by: ['bankAccountId', 'partyType'],
      where: { ...range, OR: [{ bankAccountId: { not: null } }, unrecorded] },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    listBankAccounts({}),
  ]);

  const rowFor = (account: BankAccountView | null): BankAccountSummaryRow => {
    const accountId = account?.id ?? null;
    const received = groups.find((g) => g.bankAccountId === accountId && g.partyType === PaymentPartyType.CUSTOMER);
    const paidOut = groups.find((g) => g.bankAccountId === accountId && g.partyType === PaymentPartyType.SUPPLIER);

    return {
      account,
      receivedCount: received?._count._all ?? 0,
      receivedTotal: money(received?._sum.amount),
      paidOutCount: paidOut?._count._all ?? 0,
      paidOutTotal: money(paidOut?._sum.amount),
    };
  };

  const rows = accounts
    .filter((account) => account.active || groups.some((g) => g.bankAccountId === account.id))
    .map(rowFor);

  // A group with no account only exists if it holds payments, so there is
  // always something to show when one is found.
  if (groups.some((g) => g.bankAccountId === null)) rows.push(rowFor(null));

  return rows;
}

/**
 * The payments behind one summary row, newest first, paged like the payment log.
 *
 * `id` is an account, or `none` for the Not recorded ones. An account that does
 * not exist is a 404 rather than an empty page, so a stale link is told so
 * instead of being shown a quiet account.
 */
export async function listBankAccountPayments(
  id: string,
  query: BankAccountPaymentsQuery,
): Promise<{ rows: PaymentView[]; total: number }> {
  if (id !== NOT_RECORDED_ID) {
    const account = await prisma.bankAccount.findUnique({ where: { id }, select: { id: true } });
    if (!account) throw notFound('That bank account was not found.');
  }

  const where: Prisma.PaymentWhereInput = {
    ...(await inRange(query)),
    ...(id === NOT_RECORDED_ID ? await notRecorded() : { bankAccountId: id }),
  };

  // Not `$transaction([...])` as the payment log does. A batch transaction holds
  // one connection, and with the driver adapter Prisma loads the payment's
  // customer, supplier and author in parallel on it, which `pg` warns is
  // deprecated and will drop in pg 9. Payments are only ever appended, so
  // rows and total read a moment apart cannot disagree in a way that matters.
  const [rows, count] = await Promise.all([
    prisma.payment.findMany({
      where,
      select: paymentSelect,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.payment.count({ where }),
  ]);

  return { rows: rows.map(toView), total: count };
}
