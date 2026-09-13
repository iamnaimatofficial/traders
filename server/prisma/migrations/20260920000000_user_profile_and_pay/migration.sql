-- CreateEnum
CREATE TYPE "SalaryType" AS ENUM ('FIXED', 'COMMISSION');

-- AlterTable
-- Email becomes optional: phone is now the primary way in, and a warehouse hand
-- or a booker may genuinely not have an email address.
ALTER TABLE "User"
  ALTER COLUMN "email" DROP NOT NULL,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "secondaryPhone" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "cnic" TEXT,
  ADD COLUMN "joiningDate" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "salaryType" "SalaryType" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "commissionRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Backfill: somebody already on the system joined when their record was made,
-- not on the day this migration happened to run.
UPDATE "User" SET "joiningDate" = "createdAt"::date;

-- CreateIndex
-- Both are unique only where present. Postgres allows any number of NULLs in a
-- unique index, so "no email" and "no CNIC" are not collisions with each other.
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
CREATE UNIQUE INDEX "User_cnic_key" ON "User"("cnic");

-- Every user must keep at least one way to sign in.
--
-- Both identifiers are nullable on their own, which leaves a shape the
-- application must never write: a user with neither, who can never log in and
-- whose account can only be fixed by an administrator editing it. The rule is
-- enforced here as well as in the service because it is an invariant of the
-- row, not of one code path.
--
-- Prisma cannot express a CHECK constraint and does not see this in its diff,
-- so it survives `migrate dev` rather than being dropped — but it also will not
-- be recreated from the schema. It lives here and nowhere else.
ALTER TABLE "User"
  ADD CONSTRAINT "User_login_identifier_present"
  CHECK ("phone" IS NOT NULL OR "email" IS NOT NULL);
