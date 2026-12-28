-- Orders from the online shop.
--
-- An online order is an order booking that no booker took, so "bookerId" may be
-- empty. Everything else is added. Existing bookings are BOOKER, no existing product
-- is shown online, and the smallest online order starts at Rs 1,000.

-- CreateEnum
CREATE TYPE "BookingSource" AS ENUM ('BOOKER', 'ONLINE');

-- CreateEnum
CREATE TYPE "DeliveryMethod" AS ENUM ('DELIVER', 'COLLECT');

-- CreateEnum
CREATE TYPE "OrderStep" AS ENUM ('PROCESSING', 'READY', 'DISPATCHED', 'DELIVERED');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "onlineMinimumOrder" DECIMAL(14,2) NOT NULL DEFAULT 1000;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "showOnline" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "OrderBooking" ADD COLUMN     "cancelledByCustomer" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "delivery" "DeliveryMethod",
ADD COLUMN     "shopEditedAt" TIMESTAMPTZ(3),
ADD COLUMN     "source" "BookingSource" NOT NULL DEFAULT 'BOOKER',
ALTER COLUMN "bookerId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "OrderStepChange" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "step" "OrderStep" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" UUID,

    CONSTRAINT "OrderStepChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderStepChange_bookingId_step_key" ON "OrderStepChange"("bookingId", "step");

-- CreateIndex
CREATE INDEX "OrderBooking_source_status_idx" ON "OrderBooking"("source", "status");

-- AddForeignKey
ALTER TABLE "OrderStepChange" ADD CONSTRAINT "OrderStepChange_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "OrderBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderStepChange" ADD CONSTRAINT "OrderStepChange_byId_fkey" FOREIGN KEY ("byId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

