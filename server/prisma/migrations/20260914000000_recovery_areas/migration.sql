-- Recovery routes.
--
-- A collector walks an area on a fixed day and calls on the customers there who
-- still owe money. Two things are needed for that: somewhere to name the area
-- and its day, and a way to say which area a customer sits on.
--
-- `RouteDay` is an enum because the set is genuinely closed — a business names
-- its own areas, but it cannot invent an eighth weekday.
--
-- `Customer.areaId` is nullable and `ON DELETE SET NULL`: a walk-in belongs to
-- no route, existing customers start without one, and an area is deactivated
-- rather than deleted so nothing is lost either way.

CREATE TYPE "RouteDay" AS ENUM (
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY'
);

CREATE TABLE "RecoveryArea" (
  "id"        UUID         NOT NULL,
  "name"      TEXT         NOT NULL,
  "routeDay"  "RouteDay"   NOT NULL,
  "notes"     TEXT,
  "active"    BOOLEAN      NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RecoveryArea_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RecoveryArea_name_key" ON "RecoveryArea"("name");
CREATE INDEX "RecoveryArea_routeDay_active_idx" ON "RecoveryArea"("routeDay", "active");

ALTER TABLE "Customer" ADD COLUMN "areaId" UUID;

CREATE INDEX "Customer_areaId_active_idx" ON "Customer"("areaId", "active");

ALTER TABLE "Customer"
  ADD CONSTRAINT "Customer_areaId_fkey"
  FOREIGN KEY ("areaId") REFERENCES "RecoveryArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;
