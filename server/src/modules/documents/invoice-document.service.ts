import { Prisma } from '@prisma/client';
import { getInvoice } from '../invoices/invoice.service.js';
import { prisma } from '../../config/prisma.js';
import { conflict } from '../../utils/app-error.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { amountInWords } from '../../utils/amount-in-words.js';
import { defaultLogo, readStoredImage } from '../storage/storage.service.js';
import { printableLogo } from './logo.js';

/**
 * The invoice document DTO.
 *
 * The pipeline the plan asks for is `Invoice Service → Invoice DTO → Document
 * Renderer → PDF`, and this module is the middle step. It reads figures that
 * already exist — it never recalculates a total — so the printed document and
 * the invoice screen cannot disagree. The renderer that follows receives only
 * this shape: it knows nothing about Prisma, and swapping PDF for HTML or a
 * thermal-printer format means writing another renderer, not another query.
 *
 * The one derivation made here is the running balance block (previous balance,
 * total balance, balance due), which a sales invoice in this trade carries so
 * the customer can sign against what they now owe. It is built from the ledger
 * and the invoice's own stored figures with `Prisma.Decimal`, never a float.
 */

export interface InvoiceDocumentBusiness {
  name: string;
  address: string | null;
  /** Contact numbers in print order. The letterhead prints the numbers alone. */
  phones: string[];
  currency: string;
  /** IANA zone the shop trades in — decides the date printed on the document. */
  timezone: string;
  /** Logo bytes, already read from storage; null when none is set. */
  logo: Buffer | null;
  /** Standing note printed beneath the items ("check the stock on the spot…"). */
  note: string | null;
  /** Whether the items grid prints each line’s SKU beneath its name. */
  showSku: boolean;
}

export interface InvoiceDocumentLine {
  index: number;
  productName: string;
  sku: string;
  /** The selling unit, as named at the time of sale. */
  unit: string;
  /** In the selling unit. */
  quantity: string;
  unitPrice: string;
  /** `quantity × unitPrice`, before the line discount. */
  lineSubtotal: string;
  /** Money taken off this line. */
  discount: string;
  lineTotal: string;
}

export interface InvoiceDocument {
  business: InvoiceDocumentBusiness;
  invoiceNumber: string;
  date: Date;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  /**
   * Watermark text for any invoice that is not a valid posted sale, so a
   * printout cannot pass as one.
   *
   * Two cases reach it. CANCELLED is a sale that was undone. DRAFT is a sale
   * that has not happened yet — it has moved no stock and owes no money — and it
   * is the more dangerous of the two to print unmarked, because it looks exactly
   * like a real bill and carries a `DRAFT-000004` number a customer would read
   * as an invoice number. Null only for a genuinely posted invoice.
   */
  voidLabel: string | null;
  customer: {
    /** Human-readable customer number printed on the document, e.g. `C-000123`. */
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
    typeName: string;
  };
  lines: InvoiceDocumentLine[];
  /** Sum of the lines before any discount. */
  subtotal: string;
  /** Sum of the per-line discounts. */
  itemDiscount: string;
  /** `subtotal − itemDiscount`: what the Amount column of the grid adds up to. */
  itemsTotal: string;
  /** The invoice-level discount. */
  discount: string;
  /** `itemDiscount + discount` — every reduction, as one figure for the document. */
  totalDiscount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  /** What the customer owed before this invoice was posted. */
  previousBalance: string;
  /** Previous balance plus this invoice. */
  totalBalance: string;
  /**
   * Total balance less the payment received with this invoice — what the
   * customer still owes once this delivery and its payment are accounted for.
   * Printed as the last line of the summary box, "Outstanding Balance".
   */
  balanceDue: string;
  /** Spoken name of the currency for the amount-in-words line, e.g. "Rupees". */
  currencyName: string;
  /**
   * `balanceDue` spelled out, currency included — deliberately NOT this
   * invoice's own total.
   *
   * The amount in words is the figure the customer is being asked to agree to,
   * and on a running distributor account that is what they still owe once this
   * delivery and any payment against it are counted — not the value of the
   * goods on this one delivery. It is the bottom line of the summary box, so
   * the words always restate a figure printed directly above them.
   */
  amountInWords: string;
  notes: string | null;
  preparedBy: string;
  /**
   * The order booker credited with the sale, or null when there is none.
   *
   * Null means the renderer omits the line entirely. Printing "Order Booker:
   * N/A" would put a field on a customer's document that says nothing, and the
   * brief is explicit that the absent case is a hidden field, not a placeholder.
   */
  orderBookerName: string | null;
  generatedAt: Date;
  /** Suggested download filename, without a directory. */
  filename: string;
}

/**
 * How a currency is spoken on the amount-in-words line.
 *
 * A small table rather than a library: the shop trades in one currency, and the
 * fallback — the ISO code itself — is still a correct document.
 */
const CURRENCY_WORDS: Record<string, { name: string; fraction: string }> = {
  PKR: { name: 'Rupees', fraction: 'Paisa' },
  INR: { name: 'Rupees', fraction: 'Paise' },
  NPR: { name: 'Rupees', fraction: 'Paisa' },
  LKR: { name: 'Rupees', fraction: 'Cents' },
  USD: { name: 'Dollars', fraction: 'Cents' },
  AED: { name: 'Dirhams', fraction: 'Fils' },
  SAR: { name: 'Riyals', fraction: 'Halalas' },
  GBP: { name: 'Pounds', fraction: 'Pence' },
  EUR: { name: 'Euros', fraction: 'Cents' },
};

export function currencyWords(currency: string): { name: string; fraction: string } {
  return CURRENCY_WORDS[currency.toUpperCase()] ?? { name: currency, fraction: '' };
}

export async function loadBusiness(): Promise<InvoiceDocumentBusiness> {
  const business = await prisma.business.findFirst({
    select: {
      name: true,
      address: true,
      currency: true,
      timezone: true,
      logoPath: true,
      logoKey: true,
      invoiceNote: true,
      invoiceShowSku: true,
      phones: { select: { number: true }, orderBy: { sortOrder: 'asc' } },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const stored = await readStoredImage('business', { url: business.logoPath, key: business.logoKey });

  return {
    name: business.name,
    address: business.address,
    phones: business.phones.map((phone) => phone.number),
    currency: business.currency,
    timezone: business.timezone,
    // The shop's own logo when it has uploaded one, otherwise the one shipped
    // with the API. A deployment that cannot accept uploads still prints a
    // letterhead, and a shop that simply has not got round to it gets one too.
    // A WebP upload is redrawn as a PNG, the only kinds a PDF or a workbook embeds.
    logo: await printableLogo(stored ?? (await defaultLogo())),
    note: business.invoiceNote,
    showSku: business.invoiceShowSku,
  };
}

/**
 * The customer's ledger balance before this invoice was posted.
 *
 * The invoice's own entries — the receivable and any counter payment — are
 * written in the same transaction as the invoice, so everything created before
 * the invoice row is exactly the history that preceded it. Later entries,
 * including a cancellation's reversals, are excluded too: the document shows
 * the position at the time of sale, and a reprint must say the same thing.
 */
async function balanceBefore(customerId: string, createdAt: Date): Promise<Prisma.Decimal> {
  const result = await prisma.customerTransaction.aggregate({
    where: { customerId, createdAt: { lt: createdAt } },
    _sum: { amount: true },
  });
  return result._sum.amount ?? new Prisma.Decimal(0);
}

/** Strips anything a filesystem or a Content-Disposition header would object to. */
function safeFilename(invoiceNumber: string): string {
  const cleaned = invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `invoice-${cleaned || 'document'}.pdf`;
}

export async function buildInvoiceDocument(invoiceId: string): Promise<InvoiceDocument> {
  const invoice = await getInvoice(invoiceId);
  const [business, previousBalance] = await Promise.all([
    loadBusiness(),
    balanceBefore(invoice.customerId, invoice.createdAt),
  ]);

  const totalBalance = previousBalance.add(toDecimal(invoice.total));
  const balanceDue = totalBalance.sub(toDecimal(invoice.paidAmount));
  const words = currencyWords(business.currency);

  return {
    business,
    invoiceNumber: invoice.invoiceNumber,
    date: invoice.date,
    status: invoice.status,
    voidLabel: invoice.status === 'POSTED' ? null : invoice.status,
    customer: {
      code: invoice.customerCode,
      name: invoice.customerName,
      phone: invoice.customerPhone,
      address: invoice.customerAddress,
      typeName: invoice.customerTypeName,
    },
    lines: invoice.items.map((item, position) => ({
      index: position + 1,
      productName: item.productName,
      sku: item.sku,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineSubtotal: item.lineSubtotal,
      discount: item.discount,
      lineTotal: item.lineTotal,
    })),
    subtotal: invoice.subtotal,
    itemDiscount: invoice.itemDiscount,
    itemsTotal: decimalToString(toDecimal(invoice.subtotal).sub(toDecimal(invoice.itemDiscount))),
    discount: invoice.discount,
    // One figure for everything taken off the invoice. The document shows a
    // single Discount line, so the split between per-line and invoice-level
    // discounts is added here rather than left for the renderer to work out.
    totalDiscount: decimalToString(toDecimal(invoice.itemDiscount).add(toDecimal(invoice.discount))),
    total: invoice.total,
    paidAmount: invoice.paidAmount,
    creditAmount: invoice.creditAmount,
    previousBalance: decimalToString(previousBalance),
    totalBalance: decimalToString(totalBalance),
    balanceDue: decimalToString(balanceDue),
    currencyName: words.name,
    // Spelled from the same value that is printed on the Outstanding Balance
    // row — `decimalToString` is applied to `balanceDue` for both fields — so
    // the words and the figure cannot disagree by construction. The currency
    // is spoken inside the words now that the line is labelled "Amount in
    // Words" rather than "Rupees".
    amountInWords: amountInWords(decimalToString(balanceDue), {
      currencyName: words.name,
      ...(words.fraction ? { fractionName: words.fraction } : {}),
    }),
    notes: invoice.notes,
    preparedBy: invoice.createdByName,
    orderBookerName: invoice.orderBookerName,
    generatedAt: new Date(),
    filename: safeFilename(invoice.invoiceNumber),
  };
}
