import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { toDecimal } from '../../utils/numeric.js';
import { utcInstant } from '../../utils/sql.js';
import { addRecoveredByBooker } from './booker-recovery.js';
import type { BookerLedgerEntry } from './booker-recovery.js';

/**
 * Money recovered in a period, by the booker whose credit it paid off.
 *
 * The receipts counted are those dated inside the period that were not taken
 * with a sale, the same receipts every other recovery figure counts. Each paying
 * customer's whole ledger is read, because which credit a receipt meets depends
 * on everything paid before it (see `booker-recovery.ts` for the rule).
 *
 * Keys are user ids; `null` holds money no booker's sale was owed. Amounts are
 * decimal strings. A booker with nothing recovered is absent rather than zero.
 */
export async function recoveryByBooker(range: { start?: Date; end?: Date }): Promise<Map<string | null, string>> {
  const bounds: Prisma.Sql[] = [];
  if (range.start) bounds.push(Prisma.sql`p.date >= ${utcInstant(range.start)}`);
  if (range.end) bounds.push(Prisma.sql`p.date < ${utcInstant(range.end)}`);
  const inPeriod = bounds.length > 0 ? Prisma.join(bounds, ' AND ') : Prisma.sql`TRUE`;

  const rows = await prisma.$queryRaw<
    { customerId: string; amount: string; bookerId: string | null; counted: boolean }[]
  >`
    WITH paying AS (
      SELECT DISTINCT p."customerId"
      FROM "Payment" p
      JOIN "CustomerTransaction" t
        ON t."referenceType" = 'PAYMENT' AND t."referenceId" = p.id AND t."invoiceId" IS NULL
      WHERE p."partyType" = 'CUSTOMER'::"PaymentPartyType"
        AND ${inPeriod}
    )
    SELECT
      t."customerId"::text AS "customerId",
      -- A sale comes in as the credit left on it: money taken with it paid it.
      (CASE WHEN t.type = 'INVOICE'::"LedgerEntryType" THEN i."creditAmount" ELSE t.amount END)::text AS "amount",
      CASE WHEN t.type = 'INVOICE'::"LedgerEntryType" THEN i."orderBookerId"::text END AS "bookerId",
      COALESCE(t.type = 'PAYMENT'::"LedgerEntryType" AND t."invoiceId" IS NULL AND ${inPeriod}, FALSE) AS "counted"
    FROM "CustomerTransaction" t
    JOIN paying ON paying."customerId" = t."customerId"
    LEFT JOIN "Invoice" i ON i.id = t."invoiceId"
    LEFT JOIN "Payment" p ON t."referenceType" = 'PAYMENT' AND p.id = t."referenceId"
    -- A cancelled sale leaves entirely: the sale, its reversal and any payment on it.
    WHERE (i.id IS NULL OR i.status = 'POSTED'::"InvoiceStatus")
      -- Money taken with a sale is already netted out of that sale's credit.
      AND NOT (t.type = 'PAYMENT'::"LedgerEntryType" AND t."invoiceId" IS NOT NULL)
      -- Nor did a cancelled return happen.
      AND NOT EXISTS (
        SELECT 1 FROM "SalesReturn" s
        WHERE t."referenceType" = 'SALES_RETURN' AND s.id = t."referenceId" AND s.status = 'CANCELLED'
      )
    ORDER BY t."customerId", t."createdAt", t.id
  `;

  const paisa = new Map<string | null, number>();
  let customer: string | null = null;
  let ledger: BookerLedgerEntry[] = [];
  for (const row of rows) {
    if (row.customerId !== customer) {
      addRecoveredByBooker(ledger, paisa);
      ledger = [];
      customer = row.customerId;
    }
    ledger.push({ amount: row.amount, bookerId: row.bookerId, counted: row.counted });
  }
  addRecoveredByBooker(ledger, paisa);

  return new Map([...paisa].map(([booker, amount]) => [booker, toDecimal(String(amount)).div(100).toString()]));
}
