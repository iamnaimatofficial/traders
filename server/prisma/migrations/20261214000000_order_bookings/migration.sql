-- Order bookings: orders the bookers take, waiting for the office to approve.
-- They live in their own tables so nothing counts them as sales.

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "nextBookingNumber" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "OrderBooking" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "clientRequestId" UUID NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
    "bookerId" UUID NOT NULL,
    "creditedBookerId" UUID,
    "customerId" UUID,
    "newCustomerName" TEXT,
    "newCustomerPhone" TEXT,
    "newCustomerAddress" TEXT,
    "newCustomerAreaId" UUID,
    "subtotal" DECIMAL(14,2) NOT NULL,
    "itemDiscount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL,
    "notes" TEXT,
    "bookedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "closedAt" TIMESTAMPTZ(3),
    "closedById" UUID,
    "rejectReason" TEXT,
    "invoiceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderBookingItem" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" UUID NOT NULL,
    "productName" TEXT NOT NULL,
    "unitId" UUID NOT NULL,
    "unitName" TEXT NOT NULL,
    "conversion" DECIMAL(14,3) NOT NULL DEFAULT 1,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "discountType" "LineDiscountType" NOT NULL DEFAULT 'AMOUNT',
    "discountValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "OrderBookingItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderBooking_number_key" ON "OrderBooking"("number");

-- CreateIndex
CREATE UNIQUE INDEX "OrderBooking_clientRequestId_key" ON "OrderBooking"("clientRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderBooking_invoiceId_key" ON "OrderBooking"("invoiceId");

-- CreateIndex
CREATE INDEX "OrderBooking_status_expiresAt_idx" ON "OrderBooking"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "OrderBooking_bookerId_receivedAt_idx" ON "OrderBooking"("bookerId", "receivedAt");

-- CreateIndex
CREATE INDEX "OrderBooking_closedAt_idx" ON "OrderBooking"("closedAt");

-- CreateIndex
CREATE INDEX "OrderBookingItem_bookingId_idx" ON "OrderBookingItem"("bookingId");

-- CreateIndex
CREATE INDEX "OrderBookingItem_productId_idx" ON "OrderBookingItem"("productId");

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_bookerId_fkey" FOREIGN KEY ("bookerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_creditedBookerId_fkey" FOREIGN KEY ("creditedBookerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_newCustomerAreaId_fkey" FOREIGN KEY ("newCustomerAreaId") REFERENCES "RecoveryArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBooking" ADD CONSTRAINT "OrderBooking_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBookingItem" ADD CONSTRAINT "OrderBookingItem_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "OrderBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBookingItem" ADD CONSTRAINT "OrderBookingItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Who checks booked orders. An Administrator is given a new permission only here.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", 'bookings.review' FROM "Role" r WHERE r."slug" IN ('administrator', 'staff')
ON CONFLICT DO NOTHING;

-- An order booker books; the office makes the sale and opens the customer.
DELETE FROM "RolePermission"
WHERE "permission" IN ('invoices.create', 'customers.manage')
  AND "roleId" IN (SELECT "id" FROM "Role" WHERE "slug" = 'order-booker');

-- What these people may do has changed: they sign in again once.
UPDATE "User" SET "tokenVersion" = "tokenVersion" + 1
WHERE "roleId" IN (SELECT "id" FROM "Role" WHERE "slug" IN ('administrator', 'staff', 'order-booker'));
