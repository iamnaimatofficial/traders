import { Prisma, type RouteDay } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { normaliseDecimalString } from '../../utils/numeric.js';
import { keyFromUrl, readStoredFile } from '../storage/storage.service.js';
import type { RecoveryChallanQuery } from './recovery.schema.js';

/**
 * The recovery challan.
 *
 * A collector walks one area on its day carrying a sheet of everyone there who
 * still owes money, and writes what they manage to collect against each name.
 * This module produces that sheet as a DTO; the renderer in `documents/` turns
 * it into paper.
 *
 * Nothing here invents a figure. The outstanding balance is the same
 * `SUM(CustomerTransaction.amount)` the credits screen, the dashboard and the
 * invoice document all use — positive means the customer owes the business.
 * The last payment date is read from `Payment`, which is the record of money
 * actually changing hands: a cancelled invoice reverses its ledger entries but
 * deliberately keeps its payment row, because the cash really was received.
 */

export interface RecoveryChallanLine {
  index: number;
  customerId: string;
  name: string;
  address: string | null;
  phone: string | null;
  /** Outstanding balance. Always greater than zero — settled customers are excluded. */
  balance: string;
  /** When this customer last paid anything, or null if they never have. */
  lastPaymentAt: Date | null;
}

export interface RecoveryChallanBusiness {
  name: string;
  address: string | null;
  phones: string[];
  currency: string;
  /** IANA zone the shop trades in — decides the dates printed on the sheet. */
  timezone: string;
  logo: Buffer | null;
}

export interface RecoveryChallan {
  business: RecoveryChallanBusiness;
  area: { id: string; name: string; routeDay: RouteDay; notes: string | null };
  lines: RecoveryChallanLine[];
  /** Sum of the balances on the sheet. */
  totalOutstanding: string;
  customerCount: number;
  generatedAt: Date;
  /** Suggested download filename, without a directory. */
  filename: string;
}

/**
 * The letterhead facts.
 *
 * Loaded here rather than borrowed from the invoice document service: the two
 * documents share a look, not a lifetime, and coupling the collector's sheet to
 * the invoice's DTO would mean an invoice-only field (the standing note) had to
 * travel with every challan. What must never be duplicated is a *derived
 * figure*, and none is duplicated — the balance derivation is the shared one.
 */
async function loadBusiness(): Promise<RecoveryChallanBusiness> {
  const business = await prisma.business.findFirst({
    select: {
      name: true,
      address: true,
      currency: true,
      timezone: true,
      logoPath: true,
      phones: { select: { number: true }, orderBy: { sortOrder: 'asc' } },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const key = keyFromUrl('business', business.logoPath);

  return {
    name: business.name,
    address: business.address,
    phones: business.phones.map((phone) => phone.number),
    currency: business.currency,
    timezone: business.timezone,
    logo: key ? await readStoredFile('business', key) : null,
  };
}

interface ChallanRow {
  customerId: string;
  name: string;
  address: string | null;
  phone: string | null;
  balance: string;
  lastPaymentAt: Date | null;
}

/** Strips anything a filesystem or a Content-Disposition header would object to. */
function safeFilename(areaName: string): string {
  const cleaned = areaName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `recovery-challan-${cleaned || 'area'}.pdf`;
}

export async function buildRecoveryChallan(query: RecoveryChallanQuery): Promise<RecoveryChallan> {
  const area = await prisma.recoveryArea.findUnique({
    where: { id: query.areaId },
    select: { id: true, name: true, routeDay: true, notes: true },
  });
  if (!area) throw notFound('That area was not found.');

  const business = await loadBusiness();

  /*
   * The balance is a grouped sum over the ledger; the last payment is a
   * separate scalar subquery rather than a second join.
   *
   * This is not a style choice. Joining `Payment` alongside `CustomerTransaction`
   * would multiply every ledger row by every payment row, and `SUM(t.amount)`
   * would report a customer with three payments as owing three times what they
   * do. The correlated subquery reads one value per customer and cannot fan out.
   */
  const rows = await prisma.$queryRaw<ChallanRow[]>`
    SELECT
      c.id::text                       AS "customerId",
      c.name                           AS "name",
      c.address                        AS "address",
      c.phone                          AS "phone",
      COALESCE(SUM(t.amount), 0)::text AS "balance",
      (
        SELECT MAX(p.date)
        FROM "Payment" p
        WHERE p."customerId" = c.id
      )                                AS "lastPaymentAt"
    FROM "Customer" c
    LEFT JOIN "CustomerTransaction" t ON t."customerId" = c.id
    WHERE c."areaId" = ${query.areaId}::uuid
      AND c.active = true
    GROUP BY c.id, c.name, c.address, c.phone
    -- Only the customers worth calling on. A settled account on the sheet is a
    -- wasted call, and one in advance is money owed the other way.
    HAVING COALESCE(SUM(t.amount), 0) > 0
    ORDER BY c.name ASC
  `;

  const lines = rows.map((row, index) => ({
    index: index + 1,
    customerId: row.customerId,
    name: row.name,
    address: row.address,
    phone: row.phone,
    // Raw SQL carries the column's scale; normalised so a balance reads the
    // same shape here as everywhere else in the API.
    balance: normaliseDecimalString(row.balance),
    lastPaymentAt: row.lastPaymentAt,
  }));

  const totalOutstanding = lines.reduce(
    (sum, line) => sum.add(new Prisma.Decimal(line.balance)),
    new Prisma.Decimal(0),
  );

  return {
    business,
    area,
    lines,
    totalOutstanding: totalOutstanding.toString(),
    customerCount: lines.length,
    generatedAt: new Date(),
    filename: safeFilename(area.name),
  };
}
