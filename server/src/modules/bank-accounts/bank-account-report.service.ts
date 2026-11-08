import { PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { getBusinessTimezone } from '../business/business.service.js';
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
 * right answer for it rather than a gap in the books. A method that matched
 * nothing (`paymentMethodId` is null, free text such as "Cheque") is not cash,
 * the stance `resolveBankAccount` takes when the payment is recorded.
 *
 * The one definition both the summary's row and the list behind it use, so the
 * count on the card is the number of rows the card opens.
 */
const NOT_RECORDED: Prisma.PaymentWhereInput = {
  bankAccountId: null,
  OR: [{ paymentMethodId: null }, { method: { isCash: false } }],
};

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
 * One grouped query reads every payment's account and direction; the accounts
 * themselves are a second, small read.
 */
export async function getBankAccountSummary(query: BankAccountSummaryQuery): Promise<BankAccountSummaryRow[]> {
  const [groups, accounts] = await Promise.all([
    prisma.payment.groupBy({
      by: ['bankAccountId', 'partyType'],
      where: { ...(await inRange(query)), OR: [{ bankAccountId: { not: null } }, NOT_RECORDED] },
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
    ...(id === NOT_RECORDED_ID ? NOT_RECORDED : { bankAccountId: id }),
  };

  const [rows, count] = await prisma.$transaction([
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
