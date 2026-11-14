-- Recovery status cache: one row per customer who owes, so the Credits list can filter
-- and sort by recovery status in SQL. Rebuilt from the ledger by the server; a customer
-- with no row is CLEAR. Additive: nothing existing changes.

CREATE TABLE "CustomerRecoveryCache" (
    "customerId" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "overdueAmount" DECIMAL(14,2) NOT NULL,
    "balance" DECIMAL(14,2) NOT NULL,
    "clockDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "daysLate" INTEGER NOT NULL,
    "refreshedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerRecoveryCache_pkey" PRIMARY KEY ("customerId"),
    -- Prisma does not model CHECK constraints; this one only guards the text column.
    CONSTRAINT "CustomerRecoveryCache_status_check" CHECK ("status" IN ('NOT_DUE', 'LATE', 'WARNING', 'NEEDS_VISIT'))
);

CREATE INDEX "CustomerRecoveryCache_status_daysLate_idx" ON "CustomerRecoveryCache"("status", "daysLate");

CREATE INDEX "CustomerRecoveryCache_daysLate_idx" ON "CustomerRecoveryCache"("daysLate");

ALTER TABLE "CustomerRecoveryCache" ADD CONSTRAINT "CustomerRecoveryCache_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
