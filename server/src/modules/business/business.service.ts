import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, unprocessable } from '../../utils/app-error.js';
import { assertValidTimeZone } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { IMAGE_TYPES, discardStored, releaseStored, storeFile, uploadsEnabled } from '../storage/storage.service.js';
import type { StoredFile } from '../storage/storage.service.js';
import { offerPicture } from '../storage/r2-usage.js';
import type { UpdateBusinessInput } from './business.schema.js';

/**
 * Business identity and configuration.
 *
 * Exactly one Business row exists; it is created during first-run setup. Later
 * phases read invoice prefix, currency, default payment method and low-stock
 * threshold from here rather than hardcoding them.
 */

const LOGO_MAX_BYTES = 2 * 1024 * 1024;

const businessSelect = {
  id: true,
  name: true,
  logoPath: true,
  address: true,
  phones: { select: { id: true, label: true, number: true }, orderBy: { sortOrder: 'asc' as const } },
  invoicePrefix: true,
  currency: true,
  timezone: true,
  defaultCustomerTypeId: true,
  defaultPaymentMethod: true,
  lowStockThreshold: true,
  openingCashBalance: true,
  openingCashDate: true,
  invoiceNote: true,
  invoiceShowSku: true,
  slipPaper: true,
  slipAfterSale: true,
  barcodeScanner: true,
  onlineMinimumOrder: true,
  updatedAt: true,
} satisfies Prisma.BusinessSelect;

type BusinessRow = Prisma.BusinessGetPayload<{ select: typeof businessSelect }>;

export interface BusinessView extends Omit<BusinessRow, 'lowStockThreshold' | 'openingCashBalance' | 'onlineMinimumOrder'> {
  /** Serialised as a string: JSON numbers cannot represent decimals exactly. */
  lowStockThreshold: string;
  /** Cash in the drawer when this system was adopted. */
  openingCashBalance: string;
  /** The smallest order the online shop takes; 0 is no limit. */
  onlineMinimumOrder: string;
  /**
   * Whether this deployment can keep an uploaded file.
   *
   * False on a serverless platform, whose filesystem is discarded between
   * requests. The settings screen reads it to hide a control that could only
   * ever fail — offering an upload button that returns an error is a worse
   * answer than not offering it.
   */
  uploadsEnabled: boolean;
}

function toView(row: BusinessRow): BusinessView {
  return {
    ...row,
    // A logo in R2 is not offered once the month's request allowance is used up.
    logoPath: offerPicture(row.logoPath),
    lowStockThreshold: row.lowStockThreshold.toString(),
    openingCashBalance: decimalToString(row.openingCashBalance),
    onlineMinimumOrder: decimalToString(row.onlineMinimumOrder),
    uploadsEnabled: uploadsEnabled(),
  };
}

async function requireBusinessRow(client: Prisma.TransactionClient | typeof prisma = prisma): Promise<BusinessRow> {
  const business = await client.business.findFirst({ select: businessSelect, orderBy: { createdAt: 'asc' } });
  if (!business) {
    // Only reachable if the Business row was deleted outside the application;
    // setup always creates it alongside the first administrator.
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }
  return business;
}

export async function getBusiness(): Promise<BusinessView> {
  return toView(await requireBusinessRow());
}

/**
 * The IANA zone the shop trades in.
 *
 * What decides where a day starts: "today's sales" is a question about the hours
 * the shop was open, not about UTC. Read on its own, not through `getBusiness`,
 * because a list filter needs one column and should not pay for the phone list.
 */
/** The thermal printer's roll, in millimetres; the common 80 mm when thermal printing is off. */
export async function getSlipWidth(): Promise<80 | 58> {
  const business = await prisma.business.findFirst({ select: { slipPaper: true }, orderBy: { createdAt: 'asc' } });
  return business?.slipPaper === 'MM58' ? 58 : 80;
}

export async function getBusinessTimezone(): Promise<string> {
  const business = await prisma.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } });
  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }
  return business.timezone;
}

export async function updateBusiness(input: UpdateBusinessInput): Promise<BusinessView> {
  return prisma.$transaction(async (tx) => {
    const current = await requireBusinessRow(tx);

    // Rejected here rather than at the schema, because the check needs the
    // runtime zone database and belongs with the other business rules.
    assertValidTimeZone(input.timezone);

    // A configurable default must point at a real, active customer type; the
    // alternative would be a dangling reference surfacing during invoicing.
    if (input.defaultCustomerTypeId) {
      const customerType = await tx.customerType.findUnique({
        where: { id: input.defaultCustomerTypeId },
        select: { id: true, active: true },
      });
      if (!customerType || !customerType.active) {
        throw unprocessable('The selected default customer type is not available.', {
          fieldErrors: { defaultCustomerTypeId: ['Choose an active customer type.'] },
        });
      }
    }

    // The list is replaced wholesale rather than diffed: it is short, ordered,
    // and the settings form submits the whole thing, so a diff would add a
    // matching problem without changing the outcome. Both statements run inside
    // the surrounding transaction, so the numbers are never briefly absent.
    await tx.businessPhone.deleteMany({ where: { businessId: current.id } });
    if (input.phones.length > 0) {
      await tx.businessPhone.createMany({
        data: input.phones.map((phone, index) => ({
          businessId: current.id,
          label: phone.label ?? null,
          number: phone.number,
          sortOrder: index,
        })),
      });
    }

    const updated = await tx.business.update({
      where: { id: current.id },
      data: {
        name: input.name,
        address: input.address ?? null,
        invoicePrefix: input.invoicePrefix,
        currency: input.currency,
        timezone: input.timezone,
        defaultCustomerTypeId: input.defaultCustomerTypeId ?? null,
        defaultPaymentMethod: input.defaultPaymentMethod,
        lowStockThreshold: new Prisma.Decimal(input.lowStockThreshold),
        ...(input.onlineMinimumOrder === undefined ? {} : { onlineMinimumOrder: input.onlineMinimumOrder }),
        // Absent means unchanged, not zero: a client built before these fields
        // existed sends neither, and resetting a declared opening balance to 0
        // would silently move the cash figure.
        ...(input.openingCashBalance === undefined
          ? {}
          : { openingCashBalance: toDecimal(input.openingCashBalance) }),
        ...(input.openingCashDate === undefined ? {} : { openingCashDate: input.openingCashDate }),
        invoiceNote: input.invoiceNote ?? null,
        // Absent means unchanged — see the schema.
        invoiceShowSku: input.invoiceShowSku ?? current.invoiceShowSku,
        slipPaper: input.slipPaper ?? current.slipPaper,
        slipAfterSale: input.slipAfterSale ?? current.slipAfterSale,
        barcodeScanner: input.barcodeScanner ?? current.barcodeScanner,
      },
      select: businessSelect,
    });

    logger.info({ businessId: updated.id }, 'Business settings updated');
    return toView(updated);
  });
}

/**
 * Replaces the business logo. The previous file is removed only after the new
 * path is committed, so a failed write can never leave the record pointing at a
 * file that no longer exists.
 */
export async function updateBusinessLogo(file: { buffer: Buffer; mimetype: string }): Promise<BusinessView> {
  const current = await requireBusinessRow();
  const previous = await readLogoRef(current.id);

  const stored = await storeFile({
    bucket: 'business',
    ownerId: current.id,
    buffer: file.buffer,
    mimeType: file.mimetype,
    maxBytes: LOGO_MAX_BYTES,
    allowedTypes: IMAGE_TYPES,
  });

  try {
    // As for a product picture: in R2 the same logo is the same object, so the row is
    // changed only if it still says what it said when it was read. Local files keep
    // their old last-write-wins behaviour.
    const swapped = await prisma.business.updateMany({
      where: stored.objectKey ? { id: current.id, logoPath: previous.url, logoKey: previous.key } : { id: current.id },
      data: { logoPath: stored.url, logoKey: stored.objectKey },
    });

    if (swapped.count === 0) {
      const now = await prisma.business.findUnique({ where: { id: current.id }, select: { logoKey: true } });
      // The same logo, saved by a request that got there first: nothing to undo.
      if (stored.objectKey && now?.logoKey === stored.objectKey) {
        return toView(await prisma.business.findUniqueOrThrow({ where: { id: current.id }, select: businessSelect }));
      }
      throw conflict('The logo was changed by someone else a moment ago. Reload and try again.');
    }

    const updated = await prisma.business.findUniqueOrThrow({ where: { id: current.id }, select: businessSelect });

    await releaseStored('business', current.id, previous, stored.key);

    logger.info({ businessId: updated.id, bytes: stored.bytes }, 'Business logo updated');
    return toView(updated);
  } catch (error) {
    await discardUnlessInUse(current.id, stored);
    throw error;
  }
}

/**
 * Takes back what this request stored — unless the business now names it, because
 * another request saved the same logo and committed first. If that cannot be told,
 * the object is left: an orphan is better than a deleted logo.
 */
async function discardUnlessInUse(businessId: string, stored: StoredFile): Promise<void> {
  if (stored.objectKey) {
    try {
      if ((await prisma.business.count({ where: { logoKey: stored.objectKey } })) > 0) return;
    } catch {
      return;
    }
  }
  await discardStored('business', businessId, stored);
}

export async function removeBusinessLogo(): Promise<BusinessView> {
  const current = await requireBusinessRow();
  const previous = await readLogoRef(current.id);
  const updated = await prisma.business.update({
    where: { id: current.id },
    data: { logoPath: null, logoKey: null },
    select: businessSelect,
  });

  await releaseStored('business', current.id, previous);

  return toView(updated);
}

/**
 * Where the logo is stored. Read on its own so the key, which is the storage
 * layer's business, never becomes part of what the settings screen receives.
 */
async function readLogoRef(businessId: string): Promise<{ url: string | null; key: string | null }> {
  const row = await prisma.business.findUniqueOrThrow({
    where: { id: businessId },
    select: { logoPath: true, logoKey: true },
  });
  return { url: row.logoPath, key: row.logoKey };
}
