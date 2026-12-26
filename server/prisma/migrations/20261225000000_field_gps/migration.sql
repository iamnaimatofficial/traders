-- The field app: working days, route points, visits and customer locations.
-- New tables only; nothing existing is changed.

-- CreateEnum
CREATE TYPE "TrackingEndReason" AS ENUM ('USER', 'REPLACED');

-- CreateEnum
CREATE TYPE "LocationSource" AS ENUM ('GPS', 'MAP');

-- CreateEnum
CREATE TYPE "VisitPlace" AS ENUM ('AT_SHOP', 'AWAY', 'NO_SAVED_LOCATION', 'NO_POSITION', 'NOT_ON_ROUTE');

-- CreateEnum
CREATE TYPE "NoOrderReason" AS ENUM ('ENOUGH_STOCK', 'OWNER_ABSENT', 'SHOP_CLOSED', 'PAYMENT_ISSUE', 'PRICE_TOO_HIGH', 'OTHER');

-- CreateTable
CREATE TABLE "TrackingSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "endReason" "TrackingEndReason",
    "distanceMetres" INTEGER,
    "deviceModel" TEXT,
    "appVersion" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LocationPoint" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION NOT NULL,
    "speed" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "altitude" DOUBLE PRECISION,
    "battery" INTEGER,
    "mocked" BOOLEAN NOT NULL DEFAULT false,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LocationPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerLocation" (
    "customerId" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "source" "LocationSource" NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "capturedById" UUID NOT NULL,
    "lastVerifiedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerLocation_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "CustomerLocationHistory" (
    "id" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "source" "LocationSource" NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "capturedById" UUID NOT NULL,
    "replacedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replacedById" UUID NOT NULL,

    CONSTRAINT "CustomerLocationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerVisit" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "sessionId" UUID,
    "checkInAt" TIMESTAMPTZ(3) NOT NULL,
    "checkInLatitude" DOUBLE PRECISION,
    "checkInLongitude" DOUBLE PRECISION,
    "checkInAccuracy" DOUBLE PRECISION,
    "place" "VisitPlace" NOT NULL,
    "distanceMetres" INTEGER,
    "checkOutAt" TIMESTAMPTZ(3),
    "checkOutLatitude" DOUBLE PRECISION,
    "checkOutLongitude" DOUBLE PRECISION,
    "checkOutAccuracy" DOUBLE PRECISION,
    "noOrderReason" "NoOrderReason",
    "noOrderNote" TEXT,
    "orderRequestIds" UUID[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderLocation" (
    "clientRequestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderLocation_pkey" PRIMARY KEY ("clientRequestId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrackingSession_clientId_key" ON "TrackingSession"("clientId");

-- CreateIndex
CREATE INDEX "TrackingSession_userId_startedAt_idx" ON "TrackingSession"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "LocationPoint_sessionId_recordedAt_idx" ON "LocationPoint"("sessionId", "recordedAt");

-- CreateIndex
CREATE INDEX "CustomerLocation_capturedById_idx" ON "CustomerLocation"("capturedById");

-- CreateIndex
CREATE INDEX "CustomerLocationHistory_customerId_replacedAt_idx" ON "CustomerLocationHistory"("customerId", "replacedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerVisit_clientId_key" ON "CustomerVisit"("clientId");

-- CreateIndex
CREATE INDEX "CustomerVisit_userId_checkInAt_idx" ON "CustomerVisit"("userId", "checkInAt");

-- CreateIndex
CREATE INDEX "CustomerVisit_customerId_checkInAt_idx" ON "CustomerVisit"("customerId", "checkInAt");

-- CreateIndex
CREATE INDEX "OrderLocation_userId_recordedAt_idx" ON "OrderLocation"("userId", "recordedAt");

-- AddForeignKey
ALTER TABLE "TrackingSession" ADD CONSTRAINT "TrackingSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationPoint" ADD CONSTRAINT "LocationPoint_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TrackingSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocation" ADD CONSTRAINT "CustomerLocation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocation" ADD CONSTRAINT "CustomerLocation_capturedById_fkey" FOREIGN KEY ("capturedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocationHistory" ADD CONSTRAINT "CustomerLocationHistory_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocationHistory" ADD CONSTRAINT "CustomerLocationHistory_capturedById_fkey" FOREIGN KEY ("capturedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocationHistory" ADD CONSTRAINT "CustomerLocationHistory_replacedById_fkey" FOREIGN KEY ("replacedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerVisit" ADD CONSTRAINT "CustomerVisit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerVisit" ADD CONSTRAINT "CustomerVisit_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerVisit" ADD CONSTRAINT "CustomerVisit_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TrackingSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLocation" ADD CONSTRAINT "OrderLocation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One open day per person. Prisma has no syntax for a partial index.
CREATE UNIQUE INDEX "TrackingSession_one_open" ON "TrackingSession" ("userId") WHERE "endedAt" IS NULL;
