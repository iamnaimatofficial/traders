-- Dynamic roles, permissions, and order-booker routes.
--
-- Until now a role was one of two enum values and every gate in the API named
-- `ADMIN` directly. This replaces that with roles as data and permissions as
-- the thing actually enforced, so a business can describe its own shape — a
-- storekeeper, an order booker — without a release.
--
-- The migration is written to be safe on a live database: every existing user
-- keeps exactly the access they had. ADMIN becomes the Administrator role,
-- which holds every permission; STAFF becomes the Staff role, seeded with
-- precisely the capabilities the old ungated routes gave it. Nobody gains
-- anything and nobody loses anything on deploy.
--
-- Role ids are derived from the slug with md5 rather than generated, so the
-- backfill below can name them and so every environment ends up with the same
-- ids for the system roles. No extension is needed for that.

-- 1. Roles and their permissions ---------------------------------------------

CREATE TABLE "Role" (
  "id"          UUID         NOT NULL,
  "slug"        TEXT         NOT NULL,
  "name"        TEXT         NOT NULL,
  "description" TEXT,
  "system"      BOOLEAN      NOT NULL DEFAULT false,
  "active"      BOOLEAN      NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Role_slug_key" ON "Role"("slug");
CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");
CREATE INDEX "Role_active_name_idx" ON "Role"("active", "name");

CREATE TABLE "RolePermission" (
  "roleId"     UUID NOT NULL,
  "permission" TEXT NOT NULL,
  CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId", "permission")
);

CREATE INDEX "RolePermission_permission_idx" ON "RolePermission"("permission");

ALTER TABLE "RolePermission"
  ADD CONSTRAINT "RolePermission_roleId_fkey"
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The three starting roles. These are seeds, not fixtures: an administrator may
-- rename them or change what Staff and Order Booker may do afterwards.
INSERT INTO "Role" ("id", "slug", "name", "description", "system", "active", "createdAt", "updatedAt")
VALUES
  (md5('role:administrator')::uuid, 'administrator', 'Administrator',
   'Full access to every part of the system, including users and settings.', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('role:staff')::uuid, 'staff', 'Staff',
   'Day-to-day counter work: sales, customers, stock and payments.', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('role:order-booker')::uuid, 'order-booker', 'Order Booker',
   'Works assigned area routes: books orders and collects against them in the field.', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

-- Administrator holds the whole catalogue.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT md5('role:administrator')::uuid, permission
FROM (VALUES
  ('invoices.view'), ('invoices.create'), ('invoices.cancel'), ('orders.book'),
  ('payments.view'), ('payments.receive'), ('payments.pay-supplier'),
  ('credits.view'), ('credits.adjust'),
  ('expenses.view'), ('expenses.manage'),
  ('recovery.view'), ('recovery.areas.manage'),
  ('customers.manage'), ('products.manage'),
  ('suppliers.view'), ('suppliers.manage'),
  ('stock.view'), ('stock.record'), ('reference.manage'),
  ('dashboard.view'), ('reports.view'),
  ('users.manage'), ('roles.manage'), ('business.manage')
) AS catalogue(permission);

-- Staff keeps exactly what the previously ungated routes allowed.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT md5('role:staff')::uuid, permission
FROM (VALUES
  ('dashboard.view'), ('invoices.view'), ('invoices.create'),
  ('customers.manage'), ('products.manage'), ('suppliers.view'),
  ('stock.view'), ('payments.view'), ('payments.receive'),
  ('credits.view'), ('expenses.view'), ('recovery.view'), ('reports.view')
) AS catalogue(permission);

-- An order booker works a round; they do not touch the catalogue or settings.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT md5('role:order-booker')::uuid, permission
FROM (VALUES
  ('orders.book'), ('dashboard.view'), ('invoices.view'), ('invoices.create'),
  ('customers.manage'), ('stock.view'), ('payments.view'), ('payments.receive'),
  ('credits.view'), ('recovery.view')
) AS catalogue(permission);

-- 2. Users move from the enum to a role --------------------------------------

ALTER TABLE "User" ADD COLUMN "roleId" UUID;

UPDATE "User"
SET "roleId" = CASE
  WHEN "role" = 'ADMIN' THEN md5('role:administrator')::uuid
  ELSE md5('role:staff')::uuid
END;

ALTER TABLE "User" ALTER COLUMN "roleId" SET NOT NULL;

DROP INDEX IF EXISTS "User_active_role_idx";
ALTER TABLE "User" DROP COLUMN "role";
DROP TYPE "UserRole";

CREATE INDEX "User_active_roleId_idx" ON "User"("active", "roleId");

ALTER TABLE "User"
  ADD CONSTRAINT "User_roleId_fkey"
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Route assignment ---------------------------------------------------------

CREATE TABLE "UserRoute" (
  "userId"     UUID         NOT NULL,
  "areaId"     UUID         NOT NULL,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserRoute_pkey" PRIMARY KEY ("userId", "areaId")
);

-- One booker per round. The challan names a single collector, and two people
-- walking the same area on the same day is not a route.
CREATE UNIQUE INDEX "UserRoute_areaId_key" ON "UserRoute"("areaId");

ALTER TABLE "UserRoute"
  ADD CONSTRAINT "UserRoute_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UserRoute"
  ADD CONSTRAINT "UserRoute_areaId_fkey"
  FOREIGN KEY ("areaId") REFERENCES "RecoveryArea"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. The order booker on a sale ----------------------------------------------

-- Nullable and never backfilled: sales raised before this existed were not
-- booked on a round, and inventing a booker for them would be a fabrication.
-- The invoice hides the field when it is null rather than printing "N/A".
ALTER TABLE "Invoice" ADD COLUMN "orderBookerId" UUID;

CREATE INDEX "Invoice_orderBookerId_date_idx" ON "Invoice"("orderBookerId", "date");

ALTER TABLE "Invoice"
  ADD CONSTRAINT "Invoice_orderBookerId_fkey"
  FOREIGN KEY ("orderBookerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
