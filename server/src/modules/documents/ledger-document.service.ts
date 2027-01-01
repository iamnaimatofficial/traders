import { LedgerEntryType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { normaliseDecimalString, toDecimal, decimalToString } from '../../utils/numeric.js';
import { loadBusiness } from './invoice-document.service.js';
import type { InvoiceDocumentBusiness } from './invoice-document.service.js';
import { safeSlug } from './format.js';

/**
 * The account statement DTO.
 *
 * The statement a shop hands a customer, or files for a supplier: who the account
 * is, what it stood at when the period began, every entry in the period with the
 * balance after it, and what it stands at now. Like the invoice document it reads
 * figures that already exist — it never recomputes a balance — so the paper, the
 * spreadsheet and the ledger screen cannot disagree.
 *
 * Entries are oldest first. A screen shows newest first because the question is
 * "what just happened"; a statement is read top to bottom like a bank's, and the
 * running balance only makes sense in that order.
 */

export type LedgerParty = 'customer' | 'supplier';

/** Above this a statement is a data dump, not a document; the caller is asked to narrow the dates. */
export const STATEMENT_ENTRY_LIMIT = 5000;

export interface StatementEntry {
  date: Date;
  /** What happened, in words a shopkeeper would use. */
  description: string;
  /** Invoice number or similar handle; empty when there is none. */
  reference: string;
  /** Increases what is owed on the account. Null when the entry did not. */
  charge: string | null;
  /** Reduces what is owed on the account. Null when the entry did not. */
  payment: string | null;
  /** The balance on the account immediately after this entry. */
  balance: string;
  notes: string | null;
  recordedBy: string;
}

export interface StatementDocument {
  business: InvoiceDocumentBusiness;
  party: LedgerParty;
  /** Heading word: "Customer" or "Supplier". */
  partyLabel: string;
  name: string;
  code: string | null;
  phone: string | null;
  contact: string | null;
  address: string | null;
  route: string | null;
  creditLimit: string | null;
  /** The period in words, e.g. "All activity" or "01 Sep 2026 – 30 Sep 2026". */
  periodLabel: string;
  dateFrom: string | null;
  dateTo: string | null;
  /** What the account stood at before the first entry shown. */
  openingBalance: string;
  entries: StatementEntry[];
  totalCharges: string;
  totalPayments: string;
  /** What the account stands at after the last entry shown. */
  closingBalance: string;
  /** The balance right now, whatever the period — differs from `closingBalance` for a past period. */
  currentBalance: string;
  generatedAt: Date;
  filename: string;
}

/** The words for an entry, and for a purchase on a supplier's account. */
function describe(type: LedgerEntryType, referenceType: string | null, party: LedgerParty): string {
  if (type === LedgerEntryType.INVOICE && referenceType === 'PURCHASE') return 'Purchase';
  switch (type) {
    case LedgerEntryType.OPENING_BALANCE:
      return 'Opening balance';
    case LedgerEntryType.INVOICE:
      return party === 'customer' ? 'Sale invoice' : 'Charge';
    case LedgerEntryType.PAYMENT:
      return party === 'customer' ? 'Payment received' : 'Payment made';
    case LedgerEntryType.RETURN:
      return 'Goods returned';
    case LedgerEntryType.ADJUSTMENT:
      return 'Balance adjustment';
    case LedgerEntryType.REVERSAL:
      return referenceType === 'SALES_RETURN' ? 'Reversal (cancelled return)' : 'Reversal (cancelled sale)';
    default:
      return type;
  }
}

interface RawRow {
  type: LedgerEntryType;
  amount: string;
  runningBalance: string;
  referenceType: string | null;
  /** The invoice's or the return's number. */
  documentNumber: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: Date;
}

function longDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: timezone }).format(date);
}

export async function buildStatement(
  party: LedgerParty,
  partyId: string,
  range: { dateFrom?: string; dateTo?: string },
): Promise<StatementDocument> {
  const isCustomer = party === 'customer';
  const business = await loadBusiness();
  const { start, end } = localDateBounds(range.dateFrom, range.dateTo, business.timezone);

  const header = isCustomer
    ? await prisma.customer.findUnique({
        where: { id: partyId },
        select: {
          code: true,
          name: true,
          phone: true,
          address: true,
          creditLimit: true,
          area: { select: { name: true } },
        },
      })
    : await prisma.supplier.findUnique({
        where: { id: partyId },
        select: { companyName: true, contactPerson: true, phone: true, address: true },
      });
  if (!header) throw notFound(isCustomer ? 'That customer was not found.' : 'That supplier was not found.');

  const ledger = isCustomer ? Prisma.sql`"CustomerTransaction"` : Prisma.sql`"SupplierTransaction"`;
  const foreignKey = isCustomer ? Prisma.sql`"customerId"` : Prisma.sql`"supplierId"`;
  const documentJoin = isCustomer
    ? Prisma.sql`
      LEFT JOIN "Invoice" i ON i.id = t."invoiceId"
      LEFT JOIN "SalesReturn" s ON t."referenceType" = 'SALES_RETURN' AND s.id = t."referenceId"`
    : Prisma.empty;
  const documentNumber = isCustomer ? Prisma.sql`COALESCE(i."invoiceNumber", s."returnNumber")` : Prisma.sql`NULL::text`;

  // The running balance is the cumulative sum from the account's first entry, taken
  // *before* the date filter, so a statement for September opens on what August
  // closed at rather than restarting from zero.
  const rows = await prisma.$queryRaw<RawRow[]>`
    SELECT * FROM (
      SELECT
        t.type              AS "type",
        t.amount::text      AS "amount",
        SUM(t.amount) OVER (ORDER BY t."createdAt" ASC, t.id ASC ROWS UNBOUNDED PRECEDING)::text AS "runningBalance",
        t."referenceType"   AS "referenceType",
        ${documentNumber}   AS "documentNumber",
        t.notes             AS "notes",
        u.name              AS "createdByName",
        t."createdAt"       AS "createdAt",
        t.id                AS "id"
      FROM ${ledger} t
      JOIN "User" u ON u.id = t."createdById"
      ${documentJoin}
      WHERE t.${foreignKey} = ${partyId}::uuid
    ) AS ordered
    ORDER BY "createdAt" ASC, "id" ASC
  `;

  const zero = new Prisma.Decimal(0);
  const inRange = rows.filter(
    (row) => (!start || row.createdAt >= start) && (!end || row.createdAt < end),
  );
  if (inRange.length > STATEMENT_ENTRY_LIMIT) {
    throw unprocessable(
      `This statement has ${inRange.length} entries, more than a document can sensibly hold. Choose a shorter date range.`,
      { fieldErrors: { dateFrom: ['Choose a shorter date range.'] } },
    );
  }

  const first = inRange[0];
  // Balance before the first entry shown: its running balance less its own amount;
  // with nothing in range it is whatever the last earlier entry left (or zero).
  const earlier = rows.filter((row) => start && row.createdAt < start);
  const opening = first
    ? toDecimal(first.runningBalance).sub(toDecimal(first.amount))
    : earlier.length > 0
      ? toDecimal(earlier[earlier.length - 1]!.runningBalance)
      : zero;

  let charges = zero;
  let payments = zero;
  const entries: StatementEntry[] = inRange.map((row) => {
    const amount = toDecimal(row.amount);
    if (amount.gt(0)) charges = charges.add(amount);
    else payments = payments.add(amount.neg());
    return {
      date: row.createdAt,
      description: describe(row.type, row.referenceType, party),
      reference: row.documentNumber ?? '',
      charge: amount.gt(0) ? decimalToString(amount) : null,
      payment: amount.lt(0) ? decimalToString(amount.neg()) : null,
      balance: normaliseDecimalString(row.runningBalance),
      // A note that only repeats the description adds a line and no information.
      notes: row.notes && row.notes.trim().toLowerCase() !== describe(row.type, row.referenceType, party).toLowerCase() ? row.notes : null,
      recordedBy: row.createdByName,
    };
  });

  const closing = opening.add(charges).sub(payments);
  const current = rows.length > 0 ? toDecimal(rows[rows.length - 1]!.runningBalance) : zero;

  const name = isCustomer ? (header as { name: string }).name : (header as { companyName: string }).companyName;
  const periodLabel =
    range.dateFrom || range.dateTo
      ? `${start ? longDate(start, business.timezone) : 'Beginning'} – ${
          range.dateTo ? longDate(new Date(end!.getTime() - 1), business.timezone) : 'Today'
        }`
      : 'All activity';

  const generatedAt = new Date();
  return {
    business,
    party,
    partyLabel: isCustomer ? 'Customer' : 'Supplier',
    name,
    code: isCustomer ? (header as { code: string }).code : null,
    phone: header.phone,
    contact: isCustomer ? null : (header as { contactPerson: string | null }).contactPerson,
    address: header.address,
    route: isCustomer ? ((header as { area: { name: string } | null }).area?.name ?? null) : null,
    creditLimit: isCustomer
      ? ((header as { creditLimit: Prisma.Decimal | null }).creditLimit?.toString() ?? null)
      : null,
    periodLabel,
    dateFrom: range.dateFrom ?? null,
    dateTo: range.dateTo ?? null,
    openingBalance: decimalToString(opening),
    entries,
    totalCharges: decimalToString(charges),
    totalPayments: decimalToString(payments),
    closingBalance: decimalToString(closing),
    currentBalance: decimalToString(current),
    generatedAt,
    filename: `statement-${safeSlug(name)}-${generatedAt.toISOString().slice(0, 10)}`,
  };
}
