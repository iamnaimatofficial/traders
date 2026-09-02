import { getInvoice, getCustomerBalance } from '../invoices/invoice.service.js';
import { prisma } from '../../config/prisma.js';
import { conflict } from '../../utils/app-error.js';
import { decimalToString } from '../../utils/numeric.js';
import { amountInWords } from '../../utils/amount-in-words.js';
import { keyFromUrl, readStoredFile } from '../storage/storage.service.js';

/**
 * The invoice document DTO.
 *
 * The pipeline the plan asks for is `Invoice Service → Invoice DTO → Document
 * Renderer → PDF`, and this module is the middle step. It reads figures that
 * already exist — it never recalculates a total — so the printed document and
 * the invoice screen cannot disagree. The renderer that follows receives only
 * this shape: it knows nothing about Prisma, and swapping PDF for HTML or a
 * thermal-printer format means writing another renderer, not another query.
 */

export interface InvoiceDocumentBusiness {
  name: string;
  address: string | null;
  phone: string | null;
  currency: string;
  /** IANA zone the shop trades in — decides the date printed on the document. */
  timezone: string;
  /** Logo bytes, already read from storage; null when none is set. */
  logo: Buffer | null;
}

export interface InvoiceDocumentLine {
  index: number;
  productName: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface InvoiceDocument {
  business: InvoiceDocumentBusiness;
  invoiceNumber: string;
  date: Date;
  status: 'POSTED' | 'CANCELLED';
  /** Watermark text for a cancelled invoice, so a reprint cannot pass as valid. */
  voidLabel: string | null;
  customer: {
    name: string;
    phone: string | null;
    address: string | null;
    typeName: string;
  };
  lines: InvoiceDocumentLine[];
  subtotal: string;
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  /** The customer's whole outstanding balance at the time of printing. */
  customerBalance: string;
  amountInWords: string;
  notes: string | null;
  preparedBy: string;
  generatedAt: Date;
  /** Suggested download filename, without a directory. */
  filename: string;
}

async function loadBusiness(): Promise<InvoiceDocumentBusiness> {
  const business = await prisma.business.findFirst({
    select: { name: true, address: true, phone: true, currency: true, timezone: true, logoPath: true },
    orderBy: { createdAt: 'asc' },
  });

  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const key = keyFromUrl('business', business.logoPath);

  return {
    name: business.name,
    address: business.address,
    phone: business.phone,
    currency: business.currency,
    timezone: business.timezone,
    logo: key ? await readStoredFile('business', key) : null,
  };
}

/** Strips anything a filesystem or a Content-Disposition header would object to. */
function safeFilename(invoiceNumber: string): string {
  const cleaned = invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `invoice-${cleaned || 'document'}.pdf`;
}

export async function buildInvoiceDocument(invoiceId: string): Promise<InvoiceDocument> {
  const invoice = await getInvoice(invoiceId);
  const [business, balance] = await Promise.all([loadBusiness(), getCustomerBalance(invoice.customerId)]);

  return {
    business,
    invoiceNumber: invoice.invoiceNumber,
    date: invoice.date,
    status: invoice.status,
    voidLabel: invoice.status === 'CANCELLED' ? 'CANCELLED' : null,
    customer: {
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
      lineTotal: item.lineTotal,
    })),
    subtotal: invoice.subtotal,
    discount: invoice.discount,
    total: invoice.total,
    paidAmount: invoice.paidAmount,
    creditAmount: invoice.creditAmount,
    customerBalance: decimalToString(balance),
    // Words are generated from the stored total string, so the spelled amount
    // and the printed figure come from the same value by construction.
    amountInWords: amountInWords(invoice.total),
    notes: invoice.notes,
    preparedBy: invoice.createdByName,
    generatedAt: new Date(),
    filename: safeFilename(invoice.invoiceNumber),
  };
}
