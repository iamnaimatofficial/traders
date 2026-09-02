import { LedgerEntryType, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';

export async function recordPayment(input: { partyType: PaymentPartyType; partyId: string; amount: number; date?: Date; paymentMethod: string; reference?: string; notes?: string }, userId: string) {
  const amount = new Prisma.Decimal(input.amount);
  if (amount.lte(0)) throw new AppError(422, 'Payment amount must be greater than zero.', 'INVALID_PAYMENT');
  return prisma.$transaction(async (tx) => {
    if (input.partyType === PaymentPartyType.CUSTOMER) {
      const customer = await tx.customer.findUnique({ where: { id: input.partyId } });
      if (!customer?.active) throw new AppError(404, 'Customer was not found or is inactive.', 'CUSTOMER_NOT_FOUND');
      const payment = await tx.payment.create({ data: { partyType: input.partyType, customerId: customer.id, amount, date: input.date ?? new Date(), paymentMethod: input.paymentMethod, reference: input.reference, notes: input.notes, createdById: userId } });
      await tx.customerTransaction.create({ data: { customerId: customer.id, type: LedgerEntryType.PAYMENT, amount: amount.negated(), referenceType: 'PAYMENT', referenceId: payment.id, notes: input.notes ?? 'Customer payment', createdById: userId } });
      return payment;
    }
    const supplier = await tx.supplier.findUnique({ where: { id: input.partyId } });
    if (!supplier?.active) throw new AppError(404, 'Supplier was not found or is inactive.', 'SUPPLIER_NOT_FOUND');
    const payment = await tx.payment.create({ data: { partyType: input.partyType, supplierId: supplier.id, amount, date: input.date ?? new Date(), paymentMethod: input.paymentMethod, reference: input.reference, notes: input.notes, createdById: userId } });
    await tx.supplierTransaction.create({ data: { supplierId: supplier.id, type: LedgerEntryType.PAYMENT, amount: amount.negated(), referenceType: 'PAYMENT', referenceId: payment.id, notes: input.notes ?? 'Supplier payment', createdById: userId } });
    return payment;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
