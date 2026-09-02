-- Phase 1 — authentication, users and business settings.
--
-- 1. "User"."tokenVersion" backs session revocation: it is embedded in the
--    session JWT and compared on every authenticated request, so bumping it
--    invalidates outstanding sessions without a server-side session store.
-- 2. "User"."lastLoginAt" records the most recent successful sign-in.
-- 3. "Business"."defaultCustomerTypeId" gains a real foreign key so a
--    configurable default can never dangle. ON DELETE SET NULL is correct here:
--    customer types are deactivated rather than deleted, and if one ever is
--    removed the business simply falls back to "no default".

ALTER TABLE "User"
  ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastLoginAt" TIMESTAMP(3);

CREATE INDEX "User_active_role_idx" ON "User" ("active", "role");

CREATE INDEX "Business_defaultCustomerTypeId_idx" ON "Business" ("defaultCustomerTypeId");

ALTER TABLE "Business"
  ADD CONSTRAINT "Business_defaultCustomerTypeId_fkey"
  FOREIGN KEY ("defaultCustomerTypeId") REFERENCES "CustomerType"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
