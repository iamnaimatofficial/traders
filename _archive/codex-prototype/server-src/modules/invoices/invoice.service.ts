import { InvoiceStatus, LedgerEntryType, PaymentPartyType, Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import { postStockTransaction } from '../stock/stock.service.js';

export type InvoiceItemInput = { productId: string; quantity: number; unitPrice: number };

export function calculateInvoice(items: InvoiceItemInput[], discountInput: number) {
  if (!items.length) throw new AppError(422, 'Add at least one invoice item.', 'EMPTY_INVOICE');
  const subtotal = items.reduce((sum, item) => {
    if (item.quantity <= 0 || item.unitPrice < 0) throw new AppError(422, 'Invoice quantities must be positive and prices cannot be negative.', 'INVALID_INVOICE_ITEM');
    return sum.add(new Prisma.Decimal(item.quantity).mul(item.unitPrice));
  }, new Prisma.Decimal(0));
  const discount = new Prisma.Decimal(discountInput || 0);
  if (discount.lt(0) || discount.gt(subtotal)) throw new AppError(422, 'Discount must be between zero and the subtotal.', 'INVALID_DISCOUNT');
  return { subtotal, discount, total: subtotal.sub(discount) };
}

export async function createInvoice(input: { customerId: string; date?: Date; items: InvoiceItemInput[]; discount: number; paidAmount: number; notes?: string }, userId: string) {
  return prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer?.active) throw new AppError(404, 'Customer was not found or is inactive.', 'CUSTOMER_NOT_FOUND');

    const uniqueIds = [...new Set(input.items.map((item) => item.productId))];
    if (uniqueIds.length !== input.items.length) throw new AppError(422, 'Each product may appear only once on an invoice.', 'DUPLICATE_PRODUCT');
    const products = await tx.product.findMany({ where: { id: { in: uniqueIds }, active: true } });
    if (products.length !== uniqueIds.length) throw new AppError(422, 'One or more invoice products are invalid or inactive.', 'INVALID_PRODUCT');

    const { subtotal, discount, total } = calculateInvoice(input.items, input.discount);
    const paidAmount = new Prisma.Decimal(input.paidAmount || 0);
    if (paidAmount.lt(0) || paidAmount.gt(total)) throw new AppError(422, 'Paid amount must be between zero and the invoice total.', 'INVALID_PAID_AMOUNT');
    const creditAmount = total.sub(paidAmount);

    const business = await tx.business.findFirst();
    if (!business) throw new AppError(409, 'Complete business settings before creating invoices.', 'BUSINESS_NOT_CONFIGURED');
    await tx.business.update({ where: { id: business.id }, data: { nextInvoiceNumber: { increment: 1 } } });
    const invoiceNumber = `${business.invoicePrefix}${String(business.nextInvoiceNumber).padStart(6, '0')}`;

    const invoice = await tx.invoice.create({ data: {
      invoiceNumber, date: input.date ?? new Date(), customerId: input.customerId, subtotal, discount, total, paidAmount, creditAmount, notes: input.notes, createdById: userId,
      items: { create: input.items.map((item) => {
        const product = products.find((candidate) => candidate.id === item.productId)!;
        return { productId: product.id, productName: product.name, sku: product.sku, quantity: item.quantity, unitPrice: item.unitPrice, purchasePrice: product.purchasePrice, lineTotal: new Prisma.Decimal(item.quantity).mul(item.unitPrice) };
      }) },
    }, include: { items: true, customer: true } });

    for (const item of input.items) {
      await postStockTransaction(tx, { productId: item.productId, quantity: item.quantity, direction: StockDirection.OUT, movementType: StockMovementType.SALE, referenceType: 'INVOICE', referenceId: invoice.id, notes: invoice.invoiceNumber, createdById: userId });
    }
    await tx.customerTransaction.create({ data: { customerId: customer.id, type: LedgerEntryType.INVOICE, amount: total, referenceType: 'INVOICE', referenceId: invoice.id, invoiceId: invoice.id, notes: invoice.invoiceNumber, createdById: userId } });
    if (paidAmount.gt(0)) {
      const payment = await tx.payment.create({ data: { partyType: PaymentPartyType.CUSTOMER, customerId: customer.id, amount: paidAmount, date: input.date ?? new Date(), paymentMethod: business.defaultPaymentMethod, reference: invoice.invoiceNumber, notes: 'Payment received with invoice', createdById: userId } });
      await tx.customerTransaction.create({ data: { customerId: customer.id, type: LedgerEntryType.PAYMENT, amount: paidAmount.negated(), referenceType: 'PAYMENT', referenceId: payment.id, invoiceId: invoice.id, notes: `Paid with ${invoice.invoiceNumber}`, createdById: userId } });
    }
    return invoice;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 });
}

export async function cancelInvoice(id: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({ where: { id }, include: { items: true } });
    if (!invoice) throw new AppError(404, 'Invoice was not found.', 'INVOICE_NOT_FOUND');
    if (invoice.status === InvoiceStatus.CANCELLED) throw new AppError(409, 'Invoice is already cancelled.', 'ALREADY_CANCELLED');
    for (const item of invoice.items) {
      await postStockTransaction(tx, { productId: item.productId, quantity: item.quantity, direction: StockDirection.IN, movementType: StockMovementType.REVERSAL, referenceType: 'INVOICE', referenceId: invoice.id, notes: `Cancelled ${invoice.invoiceNumber}`, createdById: userId });
    }
    await tx.customerTransaction.create({ data: { customerId: invoice.customerId, type: LedgerEntryType.REVERSAL, amount: invoice.total.negated(), referenceType: 'INVOICE', referenceId: invoice.id, invoiceId: invoice.id, notes: `Reverse ${invoice.invoiceNumber}`, createdById: userId } });
    if (invoice.paidAmount.gt(0)) await tx.customerTransaction.create({ data: { customerId: invoice.customerId, type: LedgerEntryType.REVERSAL, amount: invoice.paidAmount, referenceType: 'INVOICE', referenceId: invoice.id, invoiceId: invoice.id, notes: `Reverse initial payment on ${invoice.invoiceNumber}`, createdById: userId } });
    return tx.invoice.update({ where: { id }, data: { status: InvoiceStatus.CANCELLED }, include: { items: true, customer: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 });
}
