import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';

let numbers = 900_000;

/** An order as the online shop leaves it: no booker, and the customer's own words about who they are. */
export function createOnlineOrder(
  line: { productId: string; unitId: string; quantity?: string; conversion?: string; unitPrice?: string } | null,
  overrides: Partial<Prisma.OrderBookingUncheckedCreateInput> = {},
) {
  const quantity = line?.quantity ?? '1';
  const unitPrice = line?.unitPrice ?? '900';
  const total = String(Number(quantity) * Number(unitPrice));
  return prisma.orderBooking.create({
    data: {
      number: `BK-${(numbers += 1)}`,
      clientRequestId: randomUUID(),
      source: 'ONLINE',
      delivery: 'DELIVER',
      newCustomerName: 'Madina Store',
      newCustomerPhone: '03001234567',
      newCustomerAddress: 'Shop 4, Main bazaar',
      subtotal: total,
      total,
      bookedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
      ...(line
        ? {
            items: {
              create: [
                {
                  position: 0,
                  productId: line.productId,
                  productName: 'Spicy Nimko',
                  unitId: line.unitId,
                  unitName: 'pcs',
                  conversion: line.conversion ?? '1',
                  quantity,
                  unitPrice,
                  lineTotal: total,
                },
              ],
            },
          }
        : {}),
      ...overrides,
    },
  });
}
