-- Business contact numbers become an ordered list of up to four entries.
--
-- Written by hand rather than generated: the generated version would drop
-- `Business.phone` and lose whatever number the shop had already saved. The
-- existing number is copied into the new table as the first entry before the
-- column goes, so an installation that upgrades keeps printing the same
-- letterhead.

CREATE TABLE "BusinessPhone" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "label" TEXT,
    "number" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessPhone_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BusinessPhone_businessId_sortOrder_idx" ON "BusinessPhone"("businessId", "sortOrder");

ALTER TABLE "BusinessPhone"
    ADD CONSTRAINT "BusinessPhone_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry the existing single number over. `gen_random_uuid()` is available from
-- PostgreSQL 13 without an extension.
INSERT INTO "BusinessPhone" ("id", "businessId", "label", "number", "sortOrder")
SELECT gen_random_uuid(), "id", NULL, btrim("phone"), 0
FROM "Business"
WHERE "phone" IS NOT NULL AND btrim("phone") <> '';

ALTER TABLE "Business" DROP COLUMN "phone";
