import { Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { AppError } from '../../utils/errors.js';

type Tx = Prisma.TransactionClient;

export type StockInput = {
  productId: string;
  quantity: Prisma.Decimal | number | string;
  direction: StockDirection;
  movementType: StockMovementType;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  createdById: string;
};

export async function postStockTransaction(tx: Tx, input: StockInput) {
  const quantity = new Prisma.Decimal(input.quantity);
  if (quantity.lte(0)) throw new AppError(422, 'Stock quantity must be greater than zero.', 'INVALID_QUANTITY');

  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${input.productId}::uuid FOR UPDATE`;
  const product = await tx.product.findUnique({ where: { id: input.productId } });
  if (!product?.active) throw new AppError(404, 'Product was not found or is inactive.', 'PRODUCT_NOT_FOUND');

  const resultingStock = input.direction === StockDirection.IN
    ? product.currentStock.add(quantity)
    : product.currentStock.sub(quantity);
  if (resultingStock.lt(0)) throw new AppError(409, `Only ${product.currentStock.toString()} ${product.unit} of ${product.name} is available.`, 'INSUFFICIENT_STOCK');

  await tx.product.update({ where: { id: product.id }, data: { currentStock: resultingStock } });
  return tx.stockTransaction.create({ data: { ...input, quantity, resultingStock } });
}
