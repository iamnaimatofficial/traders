import { InvoiceStatus, Prisma } from '@prisma/client';
import type { SalaryType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { startOfDayUtc } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { recoveryByBooker } from '../recovery/booker-recovery.store.js';
import { returnsIn } from '../sales-returns/return-figures.js';
import { paysCommission } from '../users/pay.js';

/**
 * What a month's commission comes to, and what it was worked out from.
 *
 *  - **Sales**: the whole of the month's posted bills this person is named on as order
 *    booker, less the goods returned in the month from sales they booked.
 *  - **Recovery**: money customers paid later that cleared credit this person sold, the
 *    figure the dashboard and the Order booker report show. Money taken with a sale is part
 *    of the sale.
 */

export interface CommissionPart {
  /** What the percentage is taken of. */
  base: string;
  rate: string;
  amount: string;
}

export interface Commission {
  /** `base` is `sold` less `returned`, and can be below zero; the amount never is. */
  sales: CommissionPart & { sold: string; returned: string; invoiceCount: number };
  recovery: CommissionPart;
  total: string;
}

export interface PaidStaff {
  id: string;
  salaryType: SalaryType;
  commissionRate: Prisma.Decimal;
  recoveryRate: Prisma.Decimal;
}

const ZERO = new Prisma.Decimal(0);

/** Each part is rounded on its own, so the lines on a payslip add up to its total. */
const share = (base: Prisma.Decimal, rate: Prisma.Decimal): Prisma.Decimal =>
  base.gt(0) ? base.mul(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : ZERO;

function monthBounds(month: string, timeZone: string): { start: Date; end: Date } {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  return {
    start: startOfDayUtc(year, mon, 1, timeZone),
    end: startOfDayUtc(mon === 12 ? year + 1 : year, mon === 12 ? 1 : mon + 1, 1, timeZone),
  };
}

/** By user id. Anyone paid a salary alone is absent. */
export async function commissionFor(staff: readonly PaidStaff[], month: string, timeZone: string): Promise<Map<string, Commission>> {
  const earners = staff.filter((person) => paysCommission(person.salaryType));
  if (earners.length === 0) return new Map();

  const range = monthBounds(month, timeZone);
  const ids = earners.map((person) => person.id);
  const [sales, returns, recovered] = await Promise.all([
    prisma.invoice.groupBy({
      by: ['orderBookerId'],
      where: { orderBookerId: { in: ids }, status: InvoiceStatus.POSTED, date: { gte: range.start, lt: range.end } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ bookerId: string; amount: string }[]>`
      SELECT i."orderBookerId"::text AS "bookerId", SUM(source.amount)::text AS "amount"
      FROM "SalesReturnSource" source
      JOIN "SalesReturnItem" item ON item.id = source."returnItemId"
      JOIN "SalesReturn" r ON r.id = item."returnId"
      JOIN "InvoiceItem" sold ON sold.id = source."invoiceItemId"
      JOIN "Invoice" i ON i.id = sold."invoiceId"
      WHERE ${returnsIn(range)} AND i."orderBookerId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      GROUP BY 1
    `,
    // Reads whole ledgers, so only when somebody is paid by it.
    earners.some((person) => person.recoveryRate.gt(0)) ? recoveryByBooker(range) : new Map<string | null, string>(),
  ]);
  const soldBy = new Map(sales.map((row) => [row.orderBookerId, row]));
  const returnedBy = new Map(returns.map((row) => [row.bookerId, toDecimal(row.amount)]));

  return new Map(
    earners.map((person) => {
      const sold = soldBy.get(person.id)?._sum.total ?? ZERO;
      const returned = returnedBy.get(person.id) ?? ZERO;
      const net = sold.sub(returned);
      const recovery = toDecimal(recovered.get(person.id) ?? '0');
      const onSales = share(net, person.commissionRate);
      const onRecovery = share(recovery, person.recoveryRate);
      return [
        person.id,
        {
          sales: {
            sold: decimalToString(sold),
            returned: decimalToString(returned),
            invoiceCount: soldBy.get(person.id)?._count._all ?? 0,
            base: decimalToString(net),
            rate: decimalToString(person.commissionRate),
            amount: decimalToString(onSales),
          },
          recovery: {
            base: decimalToString(recovery),
            rate: decimalToString(person.recoveryRate),
            amount: decimalToString(onRecovery),
          },
          total: decimalToString(onSales.add(onRecovery)),
        },
      ];
    }),
  );
}
